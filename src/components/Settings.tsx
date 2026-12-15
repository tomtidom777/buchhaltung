import { useState, type FormEvent, type InputHTMLAttributes, type ReactNode } from 'react';
import { Download } from 'lucide-react';
import type { PageProps } from '../App';
import { api, errorText, type Settings as SettingsData } from '../lib/api';
import { centsToInput, isoToday, numberToInput, parseCents, parseNumber } from '../lib/money';
import { ErrorText, Field } from './ui';

const toForm = (s: SettingsData) => ({
  ...s,
  vat_rate: numberToInput(s.vat_rate),
  next_number: String(s.next_number),
  payment_days: String(s.payment_days),
  opening_balance: centsToInput(s.opening_balance),
});
type Form = ReturnType<typeof toForm>;

export default function Settings({ data, reload, notify }: PageProps) {
  // Nur Geändertes merken. Alles andere zeigt den Stand vom Server, denn die
  // nächste Nummer steigt zum Beispiel auch durch Rechnungen vom Handy.
  const [changes, setChanges] = useState<Partial<Form>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const form: Form = { ...toForm(data.settings), ...changes };
  const set = (key: keyof Form, value: string) => setChanges({ ...changes, [key]: value });
  const input = (key: keyof Form, props: InputHTMLAttributes<HTMLInputElement> = {}) => (
    <input className="input" value={form[key]} onChange={(e) => set(key, e.target.value)} {...props} />
  );

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    const vat_rate = parseNumber(form.vat_rate);
    const opening_balance = parseCents(form.opening_balance);
    if (vat_rate === null) return setError('Der Steuersatz ist ungültig.');
    if (opening_balance === null) return setError('Der Anfangsbestand ist ungültig.');
    setBusy(true);
    try {
      await api('PUT', '/settings', { ...form, vat_rate, opening_balance, next_number: Number(form.next_number), payment_days: Number(form.payment_days) });
      await reload();
      setChanges({});
      notify({ text: 'Einstellungen gespeichert.' });
    } catch (err) {
      setError(errorText(err));
    }
    setBusy(false);
  };

  const example = form.number_format
    .replaceAll('{JAHR}', isoToday().slice(0, 4))
    .replace(/\{NR(\d?)\}/g, (_, digits) => form.next_number.padStart(Number(digits) || 0, '0'));

  return (
    <>
      <h1 className="mb-6 text-2xl font-light tracking-tight">Einstellungen</h1>
      <form onSubmit={submit}>
        <Section title="Absender" text="Steht auf jeder Rechnung.">
          <Field label="Name oder Firma">{input('company_name')}</Field>
          <Field label="Adresse"><textarea className="input" rows={2} placeholder={'Straße 1\n12345 Ort'} value={form.address} onChange={(e) => set('address', e.target.value)} /></Field>
          <Field label="E-Mail">{input('email', { type: 'email' })}</Field>
          <Field label="Telefon">{input('phone', { type: 'tel' })}</Field>
          <Field label="Webseite">{input('website')}</Field>
        </Section>
        <Section title="Bankverbindung" text="Dorthin überweisen deine Kunden.">
          <Field label="Bank">{input('bank_name')}</Field>
          <Field label="IBAN">{input('iban', { autoCapitalize: 'characters' })}</Field>
          <Field label="BIC (optional)">{input('bic')}</Field>
        </Section>
        <Section title="Steuer" text="Einmal festlegen, dann steht es automatisch auf jeder Rechnung.">
          <Field label="Umsatzsteuer" className="sm:col-span-2">
            <select className="input" value={form.vat_mode} onChange={(e) => set('vat_mode', e.target.value)}>
              <option value="">Bitte wählen</option>
              <option value="klein">Kleinunternehmer, ohne Umsatzsteuer (§ 19 UStG)</option>
              <option value="vat">Mit Umsatzsteuer</option>
              <option value="none">Privat, ohne Steuerhinweis</option>
            </select>
          </Field>
          {form.vat_mode === 'vat' && <Field label="Steuersatz in %">{input('vat_rate', { inputMode: 'decimal' })}</Field>}
          <Field label="Steuernummer oder USt-IdNr.">{input('tax_number')}</Field>
        </Section>
        <Section title="Rechnungen" text="Vorgaben für neue Rechnungen.">
          <Field label="Nummernformat" hint={`Nächste Rechnung: ${example}`}>{input('number_format', { required: true, maxLength: 40 })}</Field>
          <Field label="Nächste Nummer">{input('next_number', { type: 'number', min: 1, required: true })}</Field>
          <Field label="Zahlungsziel in Tagen">{input('payment_days', { type: 'number', min: 0, max: 365, required: true })}</Field>
          <Field label="Einleitung" className="sm:col-span-2"><textarea className="input" rows={2} value={form.intro_text} onChange={(e) => set('intro_text', e.target.value)} /></Field>
          <Field label="Schlusstext" className="sm:col-span-2"><textarea className="input" rows={2} value={form.outro_text} onChange={(e) => set('outro_text', e.target.value)} /></Field>
        </Section>
        <Section title="Anfangsbestand" text="So viel war auf dem Konto, bevor du hier die erste Buchung einträgst.">
          <Field label="Betrag in €">{input('opening_balance')}</Field>
        </Section>
        <div className="space-y-4 border-t border-white/5 py-6">
          <ErrorText>{error}</ErrorText>
          <button className="btn-primary w-full sm:w-auto" disabled={busy || !Object.keys(changes).length}>Einstellungen speichern</button>
        </div>
      </form>
      <Section title="Daten sichern" text="Das Backup enthält Buchungen, Rechnungen und Belege. Heb regelmäßig eine Kopie außerhalb des Servers auf.">
        <a className="btn-secondary" href="/api/export/backup.zip"><Download className="h-4 w-4" />Backup herunterladen</a>
        <a className="btn-secondary" href="/api/export/buchungen.csv"><Download className="h-4 w-4" />Buchungen für Excel</a>
      </Section>
    </>
  );
}

function Section({ title, text, children }: { title: string; text: string; children: ReactNode }) {
  return (
    <section className="grid gap-4 border-t border-white/5 py-7 md:grid-cols-[220px_1fr] md:gap-10">
      <div>
        <h2 className="text-base">{title}</h2>
        <p className="mt-1 text-sm text-stone-400">{text}</p>
      </div>
      <div className="grid items-start gap-4 sm:grid-cols-2">{children}</div>
    </section>
  );
}
