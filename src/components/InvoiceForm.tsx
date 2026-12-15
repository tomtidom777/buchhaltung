import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { PageProps } from '../App';
import { api, errorText, pdfUrl, type Invoice } from '../lib/api';
import { centsToInput, daysBetween, formatDate, formatEuro, isoToday, numberToInput, parseCents, parseNumber } from '../lib/money';
import { ErrorText, Field, Modal, ServiceDateField } from './ui';

interface Row { key: number; description: string; quantity: string; unit: string; price: string }

let nextKey = 0;
const emptyRow = (): Row => ({ key: nextKey++, description: '', quantity: '1', unit: '', price: '' });
const round = (n: number) => Math.sign(n) * Math.round(Math.abs(n) + 1e-7) || 0;
const rowTotal = (r: Row) => round((parseNumber(r.quantity, 3) ?? 0) * (parseCents(r.price) ?? 0));

interface Props extends PageProps { initial: Invoice | null; onClose: () => void; onFinalized: (id: string) => void }

export default function InvoiceForm({ data, reload, notify, initial, onClose, onFinalized }: Props) {
  const { settings, customers } = data;
  const [id, setId] = useState(initial?.id ?? null);
  const [customerId, setCustomerId] = useState(initial?.customer_id ?? '');
  const [name, setName] = useState(initial?.customer_name ?? '');
  const [contact, setContact] = useState(initial?.customer_contact ?? '');
  const [address, setAddress] = useState(initial?.customer_address ?? '');
  const [email, setEmail] = useState(initial?.customer_email ?? '');
  const [saveCustomer, setSaveCustomer] = useState(true);
  // Auch ein älterer Entwurf beginnt mit dem heutigen Datum, das Zahlungsziel bleibt gleich lang.
  const days = initial ? daysBetween(initial.date, initial.due_date) : settings.payment_days;
  const [date, setDate] = useState(() => isoToday());
  const [dueDate, setDueDate] = useState(() => isoToday(days));
  const [serviceDate, setServiceDate] = useState(initial?.service_date ?? '');
  const [intro, setIntro] = useState(initial?.intro_text ?? settings.intro_text);
  const [outro, setOutro] = useState(initial?.outro_text ?? settings.outro_text);
  const [rows, setRows] = useState<Row[]>(() =>
    initial?.items.map((i) => ({ key: nextKey++, description: i.description, quantity: numberToInput(i.quantity), unit: i.unit, price: centsToInput(i.unit_price) })) ?? [emptyRow()]);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const net = rows.reduce((s, r) => s + rowTotal(r), 0);
  const vat = settings.vat_mode === 'vat' ? round((net * settings.vat_rate) / 100) : 0;
  const update = (key: number, patch: Partial<Row>) => setRows(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const pickCustomer = (value: string) => {
    setCustomerId(value);
    const c = customers.find((x) => x.id === value);
    setName(c?.name ?? '');
    setContact(c?.contact ?? '');
    setAddress(c?.address ?? '');
    setEmail(c?.email ?? '');
  };

  const changeDate = (value: string) => {
    setDate(value);
    if (value) setDueDate(isoToday(days, value));
  };

  const save = async () => {
    const items = rows.map((r, i) => {
      const quantity = parseNumber(r.quantity, 3);
      const price = parseCents(r.price);
      if (quantity === null) throw new Error(`Menge in Position ${i + 1} ist ungültig.`);
      if (price === null) throw new Error(`Preis in Position ${i + 1} ist ungültig.`);
      return { description: r.description, quantity, unit: r.unit, unit_price: price };
    });
    const body = (customer: string) => ({
      customer_id: customer || null, customer_name: name, customer_contact: contact, customer_address: address, customer_email: email,
      date, due_date: dueDate, service_date: serviceDate, items, intro_text: intro, outro_text: outro,
    });
    let invoiceId = id;
    if (invoiceId) await api('PUT', `/invoices/${invoiceId}`, body(customerId));
    else {
      invoiceId = (await api<{ id: string }>('POST', '/invoices', body(customerId))).id;
      setId(invoiceId);
    }
    if (!customerId && saveCustomer) {
      const created = (await api<{ id: string }>('POST', '/customers', { name, contact, address, email })).id;
      setCustomerId(created);
      await api('PUT', `/invoices/${invoiceId}`, body(created));
    }
    return invoiceId;
  };

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (err) {
      setError(errorText(err));
      setConfirming(false);
    }
    setBusy(false);
  };

  const saveDraft = () => run(async () => {
    await save();
    await reload();
    notify({ text: 'Entwurf gespeichert.' });
    onClose();
  });

  const preview = () => {
    // Tab sofort beim Klick öffnen, sonst blockiert ihn der Browser.
    const tab = window.open('', '_blank');
    run(async () => {
      try {
        const invoiceId = await save();
        if (tab) tab.location.href = pdfUrl(invoiceId);
        else location.href = pdfUrl(invoiceId);
      } catch (err) {
        tab?.close();
        throw err;
      }
      await reload();
    });
  };

  const finalize = () => run(async () => {
    const invoiceId = await save();
    const { number } = await api<{ number: string }>('POST', `/invoices/${invoiceId}/finalize`);
    await reload();
    notify({ text: `Rechnung ${number} ist fertig.` });
    onFinalized(invoiceId);
  });

  const remove = () => run(async () => {
    await api('DELETE', `/invoices/${id}`);
    await reload();
    notify({ text: 'Entwurf gelöscht.' });
    onClose();
  });

  return (
    <Modal wide title={initial ? 'Entwurf bearbeiten' : 'Neue Rechnung'} onClose={onClose}>
      <form className="space-y-7" onSubmit={(e) => { e.preventDefault(); if (!confirming) saveDraft(); }}>
        <section className="grid gap-4 sm:grid-cols-2">
          {customers.length > 0 && (
            <Field label="Kunde" className="sm:col-span-2">
              <select className="input" value={customerId} onChange={(e) => pickCustomer(e.target.value)}>
                <option value="">Neuer Kunde</option>
                {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                {customerId && !customers.some((c) => c.id === customerId) && <option value={customerId}>{name}</option>}
              </select>
            </Field>
          )}
          <div className="space-y-4">
            <Field label="Name oder Firma">
              <input className="input" required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label="Ansprechpartner (optional)">
              <input className="input" maxLength={200} value={contact} onChange={(e) => setContact(e.target.value)} />
            </Field>
            <Field label="E-Mail (optional)">
              <input className="input" type="email" maxLength={200} value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
          </div>
          <Field label="Adresse">
            <textarea className="input" rows={5} maxLength={500} placeholder={'Straße 1\n12345 Ort'} value={address} onChange={(e) => setAddress(e.target.value)} />
          </Field>
          {!customerId && (
            <label className="flex items-center gap-2.5 text-sm text-stone-300 sm:col-span-2">
              <input type="checkbox" className="h-4 w-4 accent-stone-200" checked={saveCustomer} onChange={(e) => setSaveCustomer(e.target.checked)} />
              Kunden für später speichern
            </label>
          )}
        </section>

        <section className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          <Field label="Rechnungsdatum"><input className="input" type="date" required value={date} onChange={(e) => changeDate(e.target.value)} /></Field>
          <Field label="Fällig am"><input className="input" type="date" required value={dueDate} onChange={(e) => setDueDate(e.target.value)} /></Field>
          <ServiceDateField className="col-span-2 sm:col-span-1" value={serviceDate} onChange={setServiceDate} />
          {initial && initial.date !== isoToday() && date === isoToday() && (
            <p className="col-span-full text-xs text-stone-400">Das Rechnungsdatum wurde auf heute gesetzt. Im Entwurf stand der {formatDate(initial.date)}.</p>
          )}
        </section>

        <section>
          <h3 className="mb-3 text-sm font-medium">Positionen</h3>
          <div className="space-y-3">
            {rows.map((r, i) => (
              <div key={r.key} className="grid grid-cols-[1fr_1fr_1.4fr] gap-3 rounded-xl border border-white/10 p-3.5 sm:grid-cols-[1fr_72px_80px_100px_96px_36px] sm:items-end">
                <Field label="Beschreibung" className="col-span-3 sm:col-span-1">
                  <textarea className="input" rows={1} required maxLength={1000} value={r.description} onChange={(e) => update(r.key, { description: e.target.value })} />
                </Field>
                <Field label="Menge"><input className="input tabular-nums" inputMode="decimal" required value={r.quantity} onChange={(e) => update(r.key, { quantity: e.target.value })} /></Field>
                <Field label="Einheit"><input className="input" maxLength={20} placeholder="Stück" value={r.unit} onChange={(e) => update(r.key, { unit: e.target.value })} /></Field>
                <Field label={settings.vat_mode === 'vat' ? 'Preis netto' : 'Preis in €'}>
                  <input className="input tabular-nums" placeholder="0,00" required value={r.price} onChange={(e) => update(r.key, { price: e.target.value })} />
                </Field>
                <div className="col-span-2 self-center text-sm tabular-nums text-stone-300 sm:col-span-1 sm:self-auto sm:pb-2.5 sm:text-right">{formatEuro(rowTotal(r))}</div>
                <button
                  type="button"
                  disabled={rows.length === 1}
                  aria-label={`Position ${i + 1} entfernen`}
                  onClick={() => setRows(rows.filter((x) => x.key !== r.key))}
                  className="justify-self-end rounded-lg p-2.5 text-stone-400 hover:text-red-400 disabled:invisible"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
          <button type="button" className="btn-secondary mt-3" onClick={() => setRows([...rows, emptyRow()])}><Plus className="h-4 w-4" />Position</button>
          <div className="mt-4 space-y-1 text-right text-sm tabular-nums">
            {settings.vat_mode === 'vat' && (
              <p className="text-stone-400">Netto {formatEuro(net)}, Umsatzsteuer {numberToInput(settings.vat_rate)} % {formatEuro(vat)}</p>
            )}
            <p className="text-xl font-light">{formatEuro(net + vat)}</p>
          </div>
        </section>

        <details className="rounded-xl border border-white/10 p-3.5">
          <summary className="cursor-pointer text-sm text-stone-300">Texte auf der Rechnung</summary>
          <div className="mt-4 space-y-4">
            <Field label="Einleitung"><textarea className="input" rows={2} value={intro} onChange={(e) => setIntro(e.target.value)} /></Field>
            <Field label="Schlusstext"><textarea className="input" rows={2} value={outro} onChange={(e) => setOutro(e.target.value)} /></Field>
          </div>
        </details>

        <ErrorText>{error}</ErrorText>
        {confirming ? (
          <div className="rounded-xl border border-white/15 p-4 text-sm">
            <p className="text-stone-200">Die Rechnung bekommt ihre Nummer und lässt sich danach nicht mehr ändern, nur noch stornieren.</p>
            {!settings.tax_number && net + vat > 25000 && (
              <p className="mt-2 text-amber-300">In den Einstellungen fehlt deine Steuernummer. Über 250 € gehört sie normalerweise auf die Rechnung.</p>
            )}
            <div className="mt-4 flex gap-3">
              <button type="button" className="btn-secondary flex-1" onClick={() => setConfirming(false)}>Zurück</button>
              <button type="button" className="btn-primary flex-1" disabled={busy} onClick={finalize}>Jetzt abschließen</button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:flex">
            {id && <button type="button" className="btn-danger" disabled={busy} onClick={remove}>Löschen</button>}
            <button type="button" className="btn-secondary sm:ml-auto" disabled={busy} onClick={(e) => e.currentTarget.form!.reportValidity() && preview()}>Vorschau</button>
            <button className="btn-secondary" disabled={busy}>Entwurf speichern</button>
            <button type="button" className={`btn-primary ${id ? '' : 'col-span-2'}`} disabled={busy} onClick={(e) => e.currentTarget.form!.reportValidity() && setConfirming(true)}>Abschließen</button>
          </div>
        )}
      </form>
    </Modal>
  );
}
