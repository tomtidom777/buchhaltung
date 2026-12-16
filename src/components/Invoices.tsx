import { useState } from 'react';
import { Download, ExternalLink, Pencil, Plus, Trash2, Upload } from 'lucide-react';
import type { PageProps } from '../App';
import { api, errorText, pdfUrl, type Invoice } from '../lib/api';
import { formatDate, formatEuro, isoToday, numberToInput } from '../lib/money';
import { Empty, ErrorText, Facts, Modal, UploadButton } from './ui';
import ImportForm from './ImportForm';
import InvoiceForm from './InvoiceForm';

export function statusOf(i: Invoice): [string, string] {
  if (i.status === 'draft') return ['Entwurf', 'text-stone-400'];
  if (i.kind === 'storno') return ['Storno', 'text-stone-400'];
  if (i.status === 'cancelled') return ['Storniert', 'text-stone-400'];
  if (i.paid >= i.gross) return ['Bezahlt', 'text-emerald-400'];
  if (i.due_date < isoToday()) return [i.paid > 0 ? `Überfällig, noch ${formatEuro(i.gross - i.paid)} offen` : 'Überfällig', 'text-red-400'];
  return [i.paid > 0 ? `Noch ${formatEuro(i.gross - i.paid)} offen` : 'Offen', 'text-amber-300'];
}

const isCancelled = (i: Invoice) => i.kind === 'storno' || i.status === 'cancelled';

export default function Invoices(props: PageProps) {
  const invoices = props.data.invoices.filter((i) => !i.hidden_at);
  const [showCancelled, setShowCancelled] = useState(false);
  const shown = invoices.filter((i) => isCancelled(i) === showCancelled);
  const [form, setForm] = useState<Invoice | 'new' | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [uploads, setUploads] = useState<{ files: File[]; index: number } | null>(null);
  const selected = invoices.find((i) => i.id === selectedId);
  const open = invoices.reduce((s, i) => (i.kind === 'invoice' && i.status === 'final' ? s + Math.max(i.gross - i.paid, 0) : s), 0);

  return (
    <>
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-sm text-stone-400">Noch offen</h1>
          <div className="mt-1 text-3xl font-light tabular-nums tracking-tight">{formatEuro(open)}</div>
        </div>
        <div className="grid w-full grid-cols-2 gap-3 sm:flex sm:w-auto">
          <UploadButton accept="application/pdf" className="btn-secondary" onFiles={(files) => setUploads({ files, index: 0 })}><Upload className="h-4 w-4" />Hochladen</UploadButton>
          <button className="btn-primary" onClick={() => setForm('new')}><Plus className="h-4 w-4" />Neue Rechnung</button>
        </div>
      </div>

      {invoices.length > 0 && (
        <div className="mb-4 grid grid-cols-2 gap-1 rounded-lg border border-white/10 p-1" role="group" aria-label="Ansicht">
          {([[false, 'Rechnungen'], [true, 'Storniert']] as const).map(([value, label]) => (
            <button key={label} type="button" aria-pressed={showCancelled === value} className={`rounded-md px-2 py-2 text-sm ${showCancelled === value ? 'bg-white/10 text-stone-100' : 'text-stone-400 hover:text-stone-200'}`} onClick={() => setShowCancelled(value)}>
              {label} ({invoices.filter((i) => isCancelled(i) === value).length})
            </button>
          ))}
        </div>
      )}

      {invoices.length === 0 ? <Empty>Noch keine Rechnungen. Lade deine bisherigen Rechnungen als PDF hoch, dann übernimmt die App auch gleich deine Absenderdaten.</Empty> : shown.length === 0 ? <Empty>{showCancelled ? 'Keine stornierten Rechnungen.' : 'Keine aktuellen Rechnungen.'}</Empty> : (
        <ul className="divide-y divide-white/5 border-y border-white/5">
          {shown.map((i) => {
            const [label, color] = statusOf(i);
            return (
              <li key={i.id}>
                <button onClick={() => setSelectedId(i.id)} className="flex w-full items-center gap-4 py-3.5 text-left hover:bg-white/[0.03] sm:px-2">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px]">{i.customer_name}</span>
                    <span className="mt-1 block text-xs tabular-nums text-stone-400">{i.number ?? 'Ohne Nummer'} · {formatDate(i.date)}</span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className={`block tabular-nums ${i.status === 'cancelled' ? 'text-stone-500 line-through' : ''}`}>{formatEuro(i.gross)}</span>
                    <span className={`mt-1 block text-xs ${color}`}>{label}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {uploads && (
        <ImportForm
          {...props}
          key={uploads.index}
          file={uploads.files[uploads.index]}
          position={uploads.files.length > 1 ? ` (${uploads.index + 1} von ${uploads.files.length})` : ''}
          onClose={() => setUploads(null)}
          onSaved={() => setUploads(uploads.index + 1 < uploads.files.length ? { ...uploads, index: uploads.index + 1 } : null)}
        />
      )}
      {form && (
        <InvoiceForm
          {...props}
          initial={form === 'new' ? null : form}
          onClose={() => setForm(null)}
          onFinalized={(id) => {
            setForm(null);
            setSelectedId(id);
          }}
        />
      )}
      {selected && <InvoiceDetail {...props} invoice={selected} onClose={() => setSelectedId(null)} onEdit={() => { setForm(selected); setSelectedId(null); }} />}
    </>
  );
}

function InvoiceDetail({ data, invoice: i, reload, notify, onClose, onEdit }: PageProps & { invoice: Invoice; onClose: () => void; onEdit: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [label, color] = statusOf(i);
  const active = i.kind === 'invoice' && i.status === 'final';
  const draft = i.status === 'draft';
  const cancelled = isCancelled(i);
  const payments = data.entries.filter((e) => e.invoice_id === i.id);

  const cancel = async () => {
    setBusy(true);
    setError('');
    try {
      const { number } = await api<{ number: string }>('POST', `/invoices/${i.id}/cancel`, { date: isoToday() });
      await reload();
      notify({ text: `Storniert mit ${number}. Du findest beide unter „Storniert“.` });
      onClose();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  const markPaid = async (paid: boolean) => {
    setBusy(true);
    setError('');
    try {
      await api('POST', `/invoices/${i.id}/${paid ? 'paid' : 'unpaid'}`);
      await reload();
      notify({ text: paid ? 'Als bezahlt markiert.' : 'Als offen markiert.' });
    } catch (err) {
      setError(errorText(err));
    }
    setBusy(false);
  };

  const hide = async () => {
    setBusy(true);
    setError('');
    try {
      await api('POST', `/invoices/${i.id}/hide`);
      await reload();
      notify({ text: 'Aus der Ansicht gelöscht.', undo: () => api('POST', `/invoices/${i.id}/show`) });
      onClose();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <Modal title={draft ? 'Rechnungsentwurf' : `${i.kind === 'storno' ? 'Storno' : 'Rechnung'} ${i.number}`} onClose={onClose}>
      <div className="mb-5 flex items-end justify-between gap-4">
        <div className="text-3xl font-light tabular-nums">{formatEuro(i.gross)}</div>
        <div className={`text-sm ${color}`}>{label}</div>
      </div>
      <Facts
        rows={[
          ['Kunde', i.customer_name],
          ['Ansprechpartner', i.customer_contact],
          ['Adresse', i.customer_address],
          ['E-Mail', i.customer_email],
          ['Rechnungsdatum', formatDate(i.date)],
          ['Leistungsdatum', i.service_date || formatDate(i.date)],
          ['Fällig am', i.kind === 'invoice' && formatDate(i.due_date)],
          ...payments.map((p): [string, string] => [`Bezahlt am ${formatDate(p.date)}`, formatEuro(p.amount)]),
        ]}
      />
      <section className="my-5">
        <h3 className="mb-2 text-xs text-stone-400">Positionen</h3>
        <ul className="divide-y divide-white/5 border-y border-white/5 text-sm">
          {i.items.map((item, n) => (
            <li key={n} className="flex justify-between gap-4 py-2.5">
              <span className="min-w-0 whitespace-pre-line break-words">{item.description}</span>
              <span className="shrink-0 tabular-nums text-stone-400">{numberToInput(item.quantity)}{item.unit && ` ${item.unit}`} × {formatEuro(item.unit_price)}</span>
            </li>
          ))}
        </ul>
        {i.vat !== 0 && <p className="mt-2 text-right text-xs tabular-nums text-stone-400">Netto {formatEuro(i.net)}, Umsatzsteuer {formatEuro(i.vat)}</p>}
      </section>
      <div className="grid grid-cols-2 gap-3">
        <a className="btn-secondary" href={pdfUrl(i.id)} target="_blank" rel="noreferrer"><ExternalLink className="h-4 w-4" />PDF öffnen</a>
        <a className="btn-secondary" href={pdfUrl(i.id, true)}><Download className="h-4 w-4" />Herunterladen</a>
        {draft && <button className="btn-primary col-span-2" onClick={onEdit}><Pencil className="h-4 w-4" />Bearbeiten</button>}
        {active && i.paid < i.gross && <button className="btn-primary col-span-2" disabled={busy} onClick={() => markPaid(true)}>Als bezahlt markieren</button>}
        {active && i.paid_at && <button className="btn-secondary col-span-2" disabled={busy} onClick={() => markPaid(false)}>Doch noch offen</button>}
      </div>
      <div className="mt-4 space-y-3">
        <ErrorText>{error}</ErrorText>
        {active && !confirming && <button className="btn-danger w-full" onClick={() => setConfirming(true)}>Rechnung stornieren</button>}
        {cancelled && !removing && <button className="btn-danger w-full" onClick={() => setRemoving(true)}><Trash2 className="h-4 w-4" />Aus der Ansicht löschen</button>}
        {removing && (
          <div className="rounded-lg border border-white/10 p-4 text-sm">
            <p className="mb-3 text-stone-300">
              Die Rechnung und ihr Storno verschwinden zusammen aus der Liste. Die PDFs bleiben im Backup aufbewahrt.
              {payments.length > 0 && ' Die gebuchte Zahlung bleibt stehen.'}
            </p>
            <div className="flex gap-3">
              <button className="btn-secondary flex-1" onClick={() => setRemoving(false)}>Abbrechen</button>
              <button className="btn flex-1 bg-red-600 text-white hover:bg-red-500" disabled={busy} onClick={hide}>Löschen</button>
            </div>
          </div>
        )}
        {confirming && (
          <div className="rounded-lg border border-white/10 p-4 text-sm">
            <p className="mb-3 text-stone-300">
              Es wird eine Stornorechnung mit eigener Nummer erstellt. Das lässt sich nicht zurücknehmen.
              {payments.length > 0 && ' Die gebuchte Zahlung bleibt stehen.'}
            </p>
            <div className="flex gap-3">
              <button className="btn-secondary flex-1" onClick={() => setConfirming(false)}>Abbrechen</button>
              <button className="btn flex-1 bg-red-600 text-white hover:bg-red-500" disabled={busy} onClick={cancel}>Stornieren</button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
