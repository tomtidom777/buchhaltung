import { useState, type FormEvent } from 'react';
import { ChevronRight, Minus, Plus, Trash2 } from 'lucide-react';
import type { PageProps } from '../App';
import { api, errorText, type CreditUse, type Customer, type Entry } from '../lib/api';
import { centsToInput, creditBalance, formatDate, formatEuro, isoToday, parseCents } from '../lib/money';
import EntryForm, { type EntryDraft } from './EntryForm';
import { ErrorText, Field, Modal } from './ui';

type Form = { use: CreditUse | null } | { payment: Entry | EntryDraft };

interface Props extends PageProps {
  /** Direkt das Guthaben dieses Kunden zeigen, sonst zuerst die Liste aller offenen Guthaben */
  customerId?: string;
  onClose: () => void;
}

/** Vorausbezahltes Geld, für das noch Arbeit aussteht. Es ist immer nur ein Dialog gleichzeitig offen. */
export default function Credits({ customerId, onClose, ...props }: Props) {
  const { customers, entries, creditUses } = props.data;
  const [selectedId, setSelectedId] = useState(customerId ?? null);
  const [form, setForm] = useState<Form | null>(null);
  const customer = customers.find((c) => c.id === selectedId);

  if (!customer) {
    const open = customers.map((c) => ({ ...c, credit: creditBalance(entries, creditUses, c.id) })).filter((c) => c.credit > 0);
    return (
      <Modal title="Offenes Guthaben" onClose={onClose}>
        <p className="mb-4 text-sm text-stone-400">Im Voraus bezahlt, die Arbeit dafür steht noch aus.</p>
        {open.length === 0 ? <p className="text-sm text-stone-300">Im Moment hat niemand offenes Guthaben.</p> : (
          <ul className="divide-y divide-white/5 border-y border-white/5">
            {open.map((c) => (
              <li key={c.id}>
                <button onClick={() => setSelectedId(c.id)} className="flex w-full items-center gap-3 py-3.5 text-left hover:bg-white/[0.03]">
                  <span className="min-w-0 flex-1 truncate text-[15px]">{c.name}</span>
                  <span className="tabular-nums">{formatEuro(c.credit)}</span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-stone-500" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Modal>
    );
  }

  if (form && 'payment' in form) return <EntryForm {...props} initial={form.payment} onClose={() => setForm(null)} />;
  if (form) return <UseForm {...props} customer={customer} initial={form.use} onClose={() => setForm(null)} />;
  return <Account {...props} customer={customer} onForm={setForm} onClose={() => (customerId ? onClose() : setSelectedId(null))} />;
}

function Account({ data, customer, onForm, onClose }: PageProps & { customer: Customer; onForm: (form: Form) => void; onClose: () => void }) {
  const credit = creditBalance(data.entries, data.creditUses, customer.id);
  const history = [
    // Buchungen kommen neueste zuerst, der Verlauf läuft von oben nach unten.
    ...data.entries.filter((e) => e.credit_customer_id === customer.id).reverse()
      .map((e) => ({ id: e.id, date: e.date, description: e.description, amount: e.credit_amount ?? 0, open: () => onForm({ payment: e }) })),
    ...data.creditUses.filter((u) => u.customer_id === customer.id)
      .map((u) => ({ id: u.id, date: u.date, description: u.description, amount: -u.amount, open: () => onForm({ use: u }) })),
  ].sort((a, b) => a.date.localeCompare(b.date));
  return (
    <Modal title={customer.name} onClose={onClose}>
      <div className="mb-5">
        <div className="text-sm text-stone-400">Guthaben</div>
        <div className="mt-1 text-3xl font-light tabular-nums">{formatEuro(credit)}</div>
      </div>
      {history.length === 0 ? (
        <p className="text-sm text-stone-400">Noch kein Guthaben. Trag es ein, sobald du Geld im Voraus bekommen hast.</p>
      ) : (
        <ul className="divide-y divide-white/5 border-y border-white/5 text-sm">
          {history.map((h) => (
            <li key={h.id}>
              <button onClick={h.open} className="flex w-full items-center justify-between gap-4 py-2.5 text-left hover:bg-white/[0.03]">
                <span className="min-w-0"><span className="block truncate">{h.description}</span><span className="text-xs tabular-nums text-stone-400">{formatDate(h.date)} · {h.amount > 0 ? 'Eingezahlt' : 'Abgezogen'}</span></span>
                <span className={`shrink-0 tabular-nums ${h.amount > 0 ? 'text-emerald-400' : 'text-stone-200'}`}>{h.amount > 0 ? '+' : '−'}{formatEuro(Math.abs(h.amount))}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-5 grid grid-cols-2 gap-3">
        <button className="btn-primary" disabled={credit <= 0} onClick={() => onForm({ use: null })}><Minus className="h-4 w-4" />Abziehen</button>
        <button className="btn-secondary" onClick={() => onForm({ payment: { type: 'in', credit_customer_id: customer.id } })}><Plus className="h-4 w-4" />Geld erhalten</button>
      </div>
    </Modal>
  );
}

function UseForm({ data, reload, notify, customer, initial, onClose }: PageProps & { customer: Customer; initial: CreditUse | null; onClose: () => void }) {
  const [amount, setAmount] = useState(initial ? centsToInput(initial.amount) : '');
  const [date, setDate] = useState(initial?.date ?? isoToday());
  const [description, setDescription] = useState(initial?.description ?? '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const available = creditBalance(data.entries, data.creditUses, customer.id) + (initial?.amount ?? 0);
  const cents = parseCents(amount) ?? 0;
  const rest = available - Math.max(cents, 0);

  const run = async (action: () => Promise<unknown>, toast: Parameters<typeof notify>[0]) => {
    setBusy(true);
    setError('');
    try {
      await action();
      await reload();
      notify(toast);
      onClose();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (cents <= 0) return setError('Bitte einen Betrag eingeben, zum Beispiel 200,00.');
    if (rest < 0) return setError(`Es sind nur noch ${formatEuro(available)} Guthaben da.`);
    const body = { customer_id: customer.id, amount: cents, date, description };
    run(() => (initial ? api('PUT', `/credit-uses/${initial.id}`, body) : api('POST', '/credit-uses', body)), { text: `Gespeichert. Noch ${formatEuro(rest)} Guthaben.` });
  };

  return (
    <Modal title={initial ? 'Abzug bearbeiten' : 'Vom Guthaben abziehen'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <p className="text-sm text-stone-300">{customer.name}, verfügbar: <span className="tabular-nums">{formatEuro(available)}</span></p>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Betrag in €">
            <input className="input tabular-nums" inputMode="decimal" placeholder="0,00" required data-autofocus={initial ? undefined : ''} value={amount} onChange={(e) => setAmount(e.target.value)} />
          </Field>
          <Field label="Datum"><input className="input" type="date" required value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        </div>
        <Field label="Wofür">
          <input className="input" required maxLength={300} placeholder="z. B. Shooting Portrait" value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <p className={`text-sm tabular-nums ${rest < 0 ? 'text-amber-300' : 'text-stone-400'}`}>
          {rest < 0 ? `Das sind ${formatEuro(-rest)} mehr, als noch da ist.` : `Danach noch übrig: ${formatEuro(rest)}`}
        </p>
        <ErrorText>{error}</ErrorText>
        <div className="flex gap-3">
          {initial && (
            <button
              type="button"
              className="btn-danger"
              disabled={busy}
              onClick={() => run(() => api('DELETE', `/credit-uses/${initial.id}`), { text: 'Abzug gelöscht.', undo: () => api('POST', `/credit-uses/${initial.id}/restore`) })}
            >
              <Trash2 className="h-4 w-4" />Löschen
            </button>
          )}
          <button className="btn-primary flex-1" disabled={busy}>{busy ? 'Speichert …' : initial ? 'Speichern' : 'Abziehen'}</button>
        </div>
      </form>
    </Modal>
  );
}
