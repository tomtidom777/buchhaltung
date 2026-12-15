import { useEffect, useState, type FormEvent } from 'react';
import { ExternalLink } from 'lucide-react';
import type { PageProps } from '../App';
import { api, errorText, scanFile, type ScannedInvoice, type Sender } from '../lib/api';
import { centsToInput, daysBetween, isoToday, parseCents } from '../lib/money';
import { ErrorText, Field, Modal, ScanStatus, scanError, ServiceDateField, useObjectUrl } from './ui';

interface Props extends PageProps { file: File; position: string; fromEntries?: boolean; onClose: () => void; onSaved: () => void }

/** Übernimmt eine schon geschriebene Rechnung. Das hochgeladene PDF bleibt das Original. */
export default function ImportForm({ data, reload, notify, file, position, fromEntries, onClose, onSaved }: Props) {
  const [form, setForm] = useState({
    number: '', customer_name: '', customer_contact: '', customer_address: '', customer_email: '', date: '', due_date: '', service_date: '', description: '', amount: '', paid_date: '',
  });
  const [klein, setKlein] = useState(data.settings.vat_mode === 'klein');
  const [sender, setSender] = useState<Sender | null>(null);
  const [useSender, setUseSender] = useState(true);
  const [status, setStatus] = useState<'reading' | 'done' | 'failed'>('reading');
  const [scanMessage, setScanMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const url = useObjectUrl(file);

  useEffect(() => {
    let active = true;
    scanFile<ScannedInvoice>(file, 'invoice').then((s) => {
      if (!active) return;
      const days = s.payment_days ?? data.settings.payment_days;
      setForm({
        number: s.number, customer_name: s.customer_name, customer_contact: s.customer_contact, customer_address: s.customer_address, customer_email: s.customer_email,
        date: s.date ?? '', due_date: s.date ? isoToday(days, s.date) : '', service_date: s.service_date, description: s.description,
        amount: s.gross ? centsToInput(s.gross) : '', paid_date: '',
      });
      setKlein(s.klein);
      setSender(s.sender);
      setStatus('done');
    }).catch((err) => {
      if (!active) return;
      setScanMessage(scanError(err));
      setStatus('failed');
    });
    return () => {
      active = false;
    };
  }, [file]);

  const set = (key: keyof typeof form, value: string) => setForm({ ...form, [key]: value });
  const changeDate = (date: string) => {
    const days = form.date && form.due_date ? daysBetween(form.date, form.due_date) : data.settings.payment_days;
    setForm({ ...form, date, due_date: date ? isoToday(days, date) : form.due_date });
  };
  const offerSender = sender && !data.settings.company_name;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const gross = parseCents(form.amount);
    if (!gross || gross <= 0) return setError('Bitte einen gültigen Betrag eingeben.');
    setBusy(true);
    setError('');
    try {
      const body = new FormData();
      body.append('data', JSON.stringify({ ...form, gross, klein, sender: offerSender && useSender ? sender : null }));
      body.append('file', file);
      await api('POST', '/invoices/import', body);
      await reload();
      notify({ text: `Rechnung ${form.number} übernommen${form.paid_date ? ' und Einnahme gebucht' : '. Du findest sie unter Rechnungen'}.` });
      onSaved();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <Modal wide unsaved title={`Rechnung übernehmen${position}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-5">
        {fromEntries && (
          <p className="text-sm text-stone-300">
            Das ist eine deiner eigenen Rechnungen. Sie kommt zu deinen Rechnungen. Trag unten bei „Bezahlt am“ ein Datum ein, wenn das Geld schon da ist.
          </p>
        )}
        <ScanStatus status={status} message={scanMessage} />
        <fieldset disabled={status === 'reading'} className="space-y-5 disabled:opacity-50">
          <a className="btn-secondary w-full" href={url} target="_blank" rel="noreferrer"><ExternalLink className="h-4 w-4 shrink-0" /><span className="truncate">{file.name}</span></a>
          <div className="grid grid-cols-2 gap-4">
            <Field label="Rechnungsnummer"><input className="input" required maxLength={60} value={form.number} onChange={(e) => set('number', e.target.value)} /></Field>
            <Field label="Betrag in €"><input className="input tabular-nums" inputMode="decimal" required value={form.amount} onChange={(e) => set('amount', e.target.value)} /></Field>
            <Field label="Rechnungsdatum"><input className="input" type="date" required value={form.date} onChange={(e) => changeDate(e.target.value)} /></Field>
            <Field label="Fällig am"><input className="input" type="date" required value={form.due_date} onChange={(e) => set('due_date', e.target.value)} /></Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Kunde"><input className="input" required maxLength={200} value={form.customer_name} onChange={(e) => set('customer_name', e.target.value)} /></Field>
            <Field label="E-Mail des Kunden"><input className="input" maxLength={200} value={form.customer_email} onChange={(e) => set('customer_email', e.target.value)} /></Field>
            <Field label="Ansprechpartner" className="sm:col-span-2"><input className="input" maxLength={200} value={form.customer_contact} onChange={(e) => set('customer_contact', e.target.value)} /></Field>
            <Field label="Adresse" className="sm:col-span-2"><textarea className="input" rows={3} maxLength={500} value={form.customer_address} onChange={(e) => set('customer_address', e.target.value)} /></Field>
            <Field label="Leistung"><input className="input" required maxLength={1000} value={form.description} onChange={(e) => set('description', e.target.value)} /></Field>
            <ServiceDateField value={form.service_date} onChange={(v) => set('service_date', v)} />
          </div>
          <Field label="Bezahlt am" hint="Mit Datum wird die Einnahme gleich mitgebucht. Leer lassen, wenn das Geld noch nicht da ist.">
            <input className="input" type="date" value={form.paid_date} onChange={(e) => set('paid_date', e.target.value)} />
          </Field>
          {offerSender && (
            <label className="flex items-start gap-2.5 text-sm text-stone-300">
              <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-stone-200" checked={useSender} onChange={(e) => setUseSender(e.target.checked)} />
              Meine Absender- und Bankdaten aus dieser Rechnung in die Einstellungen übernehmen
            </label>
          )}
          <ErrorText>{error}</ErrorText>
          <button className="btn-primary w-full" disabled={busy}>{busy ? 'Speichert …' : 'Übernehmen'}</button>
        </fieldset>
      </form>
    </Modal>
  );
}
