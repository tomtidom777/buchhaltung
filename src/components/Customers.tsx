import { useState, type FormEvent } from 'react';
import { ChevronRight, Pencil, Plus } from 'lucide-react';
import type { PageProps } from '../App';
import { api, errorText, pdfUrl, type Customer } from '../lib/api';
import { creditBalance, formatDate, formatEuro } from '../lib/money';
import { Empty, ErrorText, Facts, Field, Modal } from './ui';
import Credits from './Credits';
import { statusOf } from './Invoices';

export default function Customers(props: PageProps) {
  const { customers, entries, creditUses } = props.data;
  const [creditId, setCreditId] = useState<string | null>(null);
  const [viewingId, setViewingId] = useState<string | null>(null);
  const [editing, setEditing] = useState<Customer | 'new' | null>(null);
  const viewing = customers.find((c) => c.id === viewingId);
  return (
    <>
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-light tracking-tight">Kunden</h1>
        <button className="btn-primary" onClick={() => setEditing('new')}><Plus className="h-4 w-4" />Neuer Kunde</button>
      </div>
      {customers.length === 0 ? <Empty>Noch keine Kunden. Beim Schreiben einer Rechnung werden neue Kunden automatisch gespeichert.</Empty> : (
        <ul className="divide-y divide-white/5 border-y border-white/5">
          {customers.map((c) => {
            const credit = creditBalance(entries, creditUses, c.id);
            return (
              <li key={c.id}>
                <button onClick={() => setViewingId(c.id)} className="flex w-full items-center gap-4 py-3.5 text-left hover:bg-white/[0.03] sm:px-2">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px]">{c.name}</span>
                    <span className="mt-1 block truncate text-xs text-stone-400">{[c.contact, c.address.replace(/\n/g, ', '), c.email, c.phone].filter(Boolean).join(' · ') || 'Keine Adresse'}</span>
                  </span>
                  {credit > 0 && <span className="shrink-0 text-right text-xs text-stone-400">Guthaben<span className="block text-sm tabular-nums text-amber-300">{formatEuro(credit)}</span></span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {viewing && (
        <CustomerDetail
          {...props}
          customer={viewing}
          onCredit={() => {
            setCreditId(viewing.id);
            setViewingId(null);
          }}
          onClose={() => setViewingId(null)}
          onEdit={() => {
            setEditing(viewing);
            setViewingId(null);
          }}
        />
      )}
      {creditId && <Credits {...props} customerId={creditId} onClose={() => { setViewingId(creditId); setCreditId(null); }} />}
      {editing && <CustomerForm {...props} initial={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function CustomerDetail({ data, customer: c, onCredit, onClose, onEdit }: PageProps & { customer: Customer; onCredit: () => void; onClose: () => void; onEdit: () => void }) {
  const invoices = data.invoices.filter((i) => i.customer_id === c.id && !i.hidden_at);
  const link = 'underline decoration-white/20 underline-offset-4';
  return (
    <Modal title={c.name} onClose={onClose}>
      <div className="space-y-6">
        <Facts
          rows={[
            ['Ansprechpartner', c.contact],
            ['Adresse', c.address],
            ['E-Mail', c.email && <a className={link} href={`mailto:${c.email}`}>{c.email}</a>],
            ['Telefon', c.phone && <a className={link} href={`tel:${c.phone.replace(/[^\d+]/g, '')}`}>{c.phone}</a>],
          ]}
        />
        <button className="btn-secondary w-full !justify-between" onClick={onCredit}>
          Guthaben<span className="flex items-center gap-2 tabular-nums">{formatEuro(creditBalance(data.entries, data.creditUses, c.id))}<ChevronRight className="h-4 w-4 text-stone-500" /></span>
        </button>
        <section>
          <h3 className="mb-2 text-xs text-stone-400">Rechnungen</h3>
          {invoices.length === 0 ? <p className="text-sm text-stone-400">Noch keine Rechnungen.</p> : (
            <ul className="divide-y divide-white/5 border-y border-white/5 text-sm">
              {invoices.map((i) => {
                const [label, color] = statusOf(i);
                return (
                  <li key={i.id}>
                    <a href={pdfUrl(i.id)} target="_blank" rel="noreferrer" className="flex items-center justify-between gap-4 py-2.5 hover:bg-white/[0.03]">
                      <span className="min-w-0"><span className="block truncate">{i.number ?? 'Ohne Nummer'}</span><span className="text-xs text-stone-400">{formatDate(i.date)}</span></span>
                      <span className="shrink-0 text-right"><span className="block tabular-nums">{formatEuro(i.gross)}</span><span className={`text-xs ${color}`}>{label}</span></span>
                    </a>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
        <button className="btn-primary w-full" onClick={onEdit}><Pencil className="h-4 w-4" />Bearbeiten</button>
      </div>
    </Modal>
  );
}

function CustomerForm({ initial, reload, notify, onClose }: PageProps & { initial: Customer | null; onClose: () => void }) {
  const [form, setForm] = useState({
    name: initial?.name ?? '', contact: initial?.contact ?? '', address: initial?.address ?? '', email: initial?.email ?? '', phone: initial?.phone ?? '',
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (key: keyof typeof form, value: string) => setForm({ ...form, [key]: value });

  const run = async (action: () => Promise<unknown>, text: string) => {
    setBusy(true);
    try {
      await action();
      await reload();
      notify({ text });
      onClose();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    run(() => (initial ? api('PUT', `/customers/${initial.id}`, form) : api('POST', '/customers', form)), 'Kunde gespeichert.');
  };

  return (
    <Modal title={initial ? 'Kunde bearbeiten' : 'Neuer Kunde'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Name oder Firma"><input className="input" required maxLength={200} value={form.name} onChange={(e) => set('name', e.target.value)} /></Field>
        <Field label="Ansprechpartner (optional)"><input className="input" maxLength={200} value={form.contact} onChange={(e) => set('contact', e.target.value)} /></Field>
        <Field label="Adresse"><textarea className="input" rows={3} maxLength={500} placeholder={'Straße 1\n12345 Ort'} value={form.address} onChange={(e) => set('address', e.target.value)} /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="E-Mail (optional)"><input className="input" type="email" maxLength={200} value={form.email} onChange={(e) => set('email', e.target.value)} /></Field>
          <Field label="Telefon (optional)"><input className="input" type="tel" maxLength={60} value={form.phone} onChange={(e) => set('phone', e.target.value)} /></Field>
        </div>
        <ErrorText>{error}</ErrorText>
        <div className="flex gap-3">
          {initial && (
            <button type="button" className="btn-danger" disabled={busy} onClick={() => run(() => api('DELETE', `/customers/${initial.id}`), 'Kunde gelöscht. Seine Rechnungen bleiben erhalten.')}>Löschen</button>
          )}
          <button className="btn-primary flex-1" disabled={busy}>Speichern</button>
        </div>
      </form>
    </Modal>
  );
}
