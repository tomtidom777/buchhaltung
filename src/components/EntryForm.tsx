import { useEffect, useRef, useState, type FormEvent } from 'react';
import { FileText, Trash2, Upload, X } from 'lucide-react';
import type { PageProps } from '../App';
import { api, errorText, scanFile, type Attachment, type Entry, type Invoice, type ScannedEntry } from '../lib/api';
import { centsToInput, formatDate, formatEuro, isoToday, parseCents } from '../lib/money';
import Scanner, { canScan, ScanButton } from './Scanner';
import { ErrorText, Field, InvoicePreview, Modal, RECEIPT_TYPES, ScanStatus, scanError, UploadButton, useObjectUrl } from './ui';

const NEW_CUSTOMER = 'new';

/** Wie in server/lib/upload.js */
const MAX_FILES = 10;

export type EntryDraft = Partial<Omit<Entry, 'id'>> & { type: 'in' | 'out' };

interface Props extends PageProps {
  initial: Entry | EntryDraft;
  /** Hochgeladener Beleg, aus dem die Felder gefüllt werden */
  file?: File;
  position?: string;
  /** Der Beleg ist eine eigene Rechnung, die noch nicht unter „Rechnungen“ steht */
  onOwnInvoice?: () => void;
  onClose: () => void;
  onSaved?: () => void;
}

export default function EntryForm({ data, reload, notify, initial, file, position = '', onOwnInvoice, onClose, onSaved = onClose }: Props) {
  // Nach dem ersten Speichern bekannt: schlägt danach nur der Upload fehl, entsteht keine doppelte Buchung.
  const [id, setId] = useState('id' in initial ? initial.id : null);
  const [type, setType] = useState(initial.type);
  const [date, setDate] = useState(initial.date ?? isoToday());
  const [amount, setAmount] = useState(initial.amount ? centsToInput(initial.amount) : '');
  const [description, setDescription] = useState(initial.description ?? '');
  const [note, setNote] = useState(initial.note ?? '');
  const [invoiceId, setInvoiceId] = useState(initial.invoice_id ?? '');
  const [isCredit, setIsCredit] = useState(Boolean(initial.credit_customer_id));
  const [creditCustomer, setCreditCustomer] = useState(initial.credit_customer_id ?? (data.customers.length ? '' : NEW_CUSTOMER));
  // null: der ganze Betrag ist Guthaben
  const [creditPart, setCreditPart] = useState(initial.credit_amount && initial.credit_amount !== initial.amount ? centsToInput(initial.credit_amount) : null);
  const [newCustomer, setNewCustomer] = useState('');
  const [existing, setExisting] = useState<Attachment[]>(initial.attachments ?? []);
  const [removed, setRemoved] = useState<string[]>([]);
  const [files, setFiles] = useState<File[]>(file ? [file] : []);
  const [scan, setScan] = useState<'reading' | 'done' | 'failed' | null>(null);
  const [scanMessage, setScanMessage] = useState('');
  const [choosing, setChoosing] = useState(false);
  const [photos, setPhotos] = useState<File[] | null>(null);
  const touched = useRef({ date: false, type: !file });
  const preview = useObjectUrl(files.find((f) => f.type.startsWith('image/')));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const invoices = data.invoices.filter((i) => i.kind === 'invoice' && (i.status === 'final' || i.id === initial.invoice_id));

  const suggestion = (value: string) => {
    const invoice = invoices.find((i) => i.id === value);
    return {
      amount: invoice ? centsToInput(invoice.gross > invoice.paid ? invoice.gross - invoice.paid : invoice.gross) : '',
      description: invoice ? `Rechnung ${invoice.number}, ${invoice.customer_name}` : '',
    };
  };
  /** Füllt Betrag und Beschreibung, aber überschreibt nichts, was selbst eingetippt wurde. */
  const pickInvoice = (value: string) => {
    const before = suggestion(invoiceId);
    const next = suggestion(value);
    setInvoiceId(value);
    if (!amount || amount === before.amount) setAmount(next.amount);
    if (!description || description === before.description) setDescription(next.description);
  };

  const toggleCredit = (on: boolean) => {
    setIsCredit(on);
    // Gehört eine Rechnung dazu, ist der Kunde schon klar.
    const known = invoices.find((i) => i.id === invoiceId)?.customer_id;
    if (on && !creditCustomer && data.customers.some((c) => c.id === known)) setCreditCustomer(known!);
  };

  /** Füllt nur Felder, die noch leer oder unberührt sind. */
  const readReceipt = async (receipt: File) => {
    setScan('reading');
    setScanMessage('');
    try {
      const s = await scanFile<ScannedEntry>(receipt, 'entry');
      if (s.own_invoice && !s.invoice_id && receipt.type === 'application/pdf' && onOwnInvoice) return onOwnInvoice();
      setAmount((v) => v || (s.amount ? centsToInput(s.amount) : ''));
      setDescription((v) => v || s.description);
      if (s.date && !touched.current.date) setDate(s.date);
      if (!touched.current.type) setType(s.type);
      if (s.invoice_id) setInvoiceId((v) => v || s.invoice_id!);
      setScan(s.amount || s.description || s.date ? 'done' : 'failed');
    } catch (err) {
      setScanMessage(scanError(err));
      setScan('failed');
    }
  };

  useEffect(() => {
    if (file) readReceipt(file);
  }, [file]);

  const addFiles = (picked: File[]) => {
    if (files.length + picked.length > MAX_FILES) setError(`Es gehen höchstens ${MAX_FILES} Dateien auf einmal. Speichere zuerst und füge den Rest danach hinzu.`);
    setFiles([...files, ...picked].slice(0, MAX_FILES));
    if (!id && !files.length && (!amount || !description)) readReceipt(picked[0]);
  };

  const cents = parseCents(amount);
  const creditCents = creditPart === null ? cents : parseCents(creditPart);
  const duplicate = !id && data.entries.find((e) => e.type === type && e.date === date && e.amount === cents);

  const chosen = type === 'in' ? data.invoices.find((i) => i.id === invoiceId) : undefined;
  const linked = !id && type === 'in' && data.invoices.find((i) => i.id === invoiceId);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!cents || cents <= 0) return setError('Bitte einen Betrag eingeben, zum Beispiel 49,90.');
    if (type === 'in' && isCredit) {
      if (!creditCents || creditCents <= 0) return setError('Bitte eintragen, wie viel davon Guthaben ist.');
      if (creditCents > cents) return setError('Das Guthaben kann nicht größer sein als der Betrag.');
    }
    setBusy(true);
    setError('');
    try {
      let creditId = type === 'in' && isCredit ? creditCustomer : null;
      if (creditId === NEW_CUSTOMER) {
        creditId = (await api<{ id: string }>('POST', '/customers', { name: newCustomer })).id;
        setCreditCustomer(creditId);
        await reload();
      }
      const body = { type, date, amount: cents, description, note, invoice_id: type === 'in' ? invoiceId || null : null, credit_customer_id: creditId, credit_amount: creditId ? creditCents : null };
      let entryId = id;
      if (entryId) await api('PUT', `/entries/${entryId}`, body);
      else {
        entryId = (await api<{ id: string }>('POST', '/entries', body)).id;
        setId(entryId);
      }
      for (const a of removed) {
        await api('DELETE', `/attachments/${a}`);
        setRemoved((list) => list.filter((r) => r !== a));
      }
      if (files.length) {
        const form = new FormData();
        files.forEach((f) => form.append('files', f));
        await api('POST', `/entries/${entryId}/attachments`, form);
        setFiles([]);
      }
      await reload();
      notify({ text: 'Buchung gespeichert.' });
      onSaved();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
      reload();
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await api('DELETE', `/entries/${id}`);
      await reload();
      notify({ text: 'Buchung gelöscht.', undo: () => api('POST', `/entries/${id}/restore`) });
      onClose();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <>
      <Modal unsaved={Boolean(file)} title={`${type === 'in' ? 'Einnahme' : 'Ausgabe'}${id ? ' bearbeiten' : ''}${position}`} onClose={onClose}>
        <form onSubmit={submit} className="space-y-4">
          {scan && <ScanStatus status={scan} message={scanMessage} />}
          {preview && <a href={preview} target="_blank" rel="noreferrer" className="block"><img src={preview} alt="Vorschau des Belegs" className="max-h-52 w-full rounded-lg bg-black/40 object-contain" /></a>}
          <div className="grid grid-cols-2 gap-1 rounded-lg border border-white/10 p-1" role="group" aria-label="Art der Buchung">
            {(['in', 'out'] as const).map((t) => (
              <button key={t} type="button" aria-pressed={type === t} onClick={() => { touched.current.type = true; setType(t); }} className={`rounded-md py-2 text-sm ${type === t ? 'bg-white/10 text-stone-100' : 'text-stone-400'}`}>
                {t === 'in' ? 'Einnahme' : 'Ausgabe'}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Field label="Betrag in €">
              <input className="input tabular-nums" inputMode="decimal" placeholder="0,00" required data-autofocus={id ? undefined : ''} value={amount} onChange={(e) => setAmount(e.target.value)} />
            </Field>
            <Field label="Datum">
              <input className="input" type="date" required value={date} onChange={(e) => { touched.current.date = true; setDate(e.target.value); }} />
            </Field>
          </div>

          <Field label="Beschreibung">
            <input className="input" required maxLength={300} placeholder={type === 'in' ? 'z. B. Fotoshooting Müller' : 'z. B. Speicherkarten'} value={description} onChange={(e) => setDescription(e.target.value)} />
          </Field>

          {type === 'in' && (
            <div className="space-y-3 rounded-lg border border-white/10 p-3.5">
              <label className="flex items-start gap-2.5 text-sm">
                <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-stone-200" checked={isCredit} onChange={(e) => toggleCredit(e.target.checked)} />
                <span>Als Guthaben<span className="mt-0.5 block text-xs text-stone-400">Ganz oder teilweise im Voraus bezahlt, die Arbeit kommt noch.</span></span>
              </label>
              {isCredit && (
                <div>
                  <Field label="Davon Guthaben in €">
                    <input className="input tabular-nums" inputMode="decimal" placeholder="0,00" required value={creditPart ?? amount} onChange={(e) => setCreditPart(e.target.value)} />
                  </Field>
                  {cents !== null && cents > 0 && creditCents !== null && creditCents > 0 && (
                    <p className={`mt-1.5 text-xs tabular-nums ${creditCents > cents ? 'text-amber-300' : 'text-stone-400'}`}>
                      {creditCents > cents ? 'Das ist mehr als der ganze Betrag.' : creditCents === cents ? 'Der ganze Betrag ist Guthaben.' : `Schon geleistet: ${formatEuro(cents - creditCents)}`}
                    </p>
                  )}
                </div>
              )}
              {isCredit && (
                <Field label="Guthaben von">
                  <select className="input" required value={creditCustomer} onChange={(e) => setCreditCustomer(e.target.value)}>
                    <option value="" disabled>Bitte wählen</option>
                    {data.customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    <option value={NEW_CUSTOMER}>Neue Person …</option>
                  </select>
                </Field>
              )}
              {isCredit && creditCustomer === NEW_CUSTOMER && (
                <Field label="Name der neuen Person"><input className="input" required maxLength={200} value={newCustomer} onChange={(e) => setNewCustomer(e.target.value)} /></Field>
              )}
            </div>
          )}

          <div>
            <div className="mb-1.5 text-xs text-stone-400">Anhänge</div>
            {chosen && (
              <div className="mb-1.5">
                <InvoicePreview id={chosen.id} title={`Rechnung ${chosen.number}, ${chosen.customer_name}`}>
                  <button type="button" className="btn-danger w-full !rounded-none border-t border-white/5" onClick={() => pickInvoice('')}><X className="h-4 w-4" />Rechnung entfernen</button>
                </InvoicePreview>
              </div>
            )}
            <ul className="space-y-1.5">
              {existing.map((a) => (
                <FileRow
                  key={a.id}
                  name={a.name}
                  href={`/api/attachments/${a.id}`}
                  onRemove={() => {
                    setExisting(existing.filter((x) => x !== a));
                    setRemoved([...removed, a.id]);
                  }}
                />
              ))}
              {files.map((f, i) => <FileRow key={`${f.name}-${i}`} name={f.name} onRemove={() => setFiles(files.filter((x) => x !== f))} />)}
            </ul>
            <div className="mt-1.5 grid grid-cols-2 gap-3">
              {canScan && <ScanButton className="btn-secondary border-dashed" onFiles={setPhotos} />}
              <UploadButton accept={RECEIPT_TYPES} className={`btn-secondary border-dashed ${canScan ? '' : 'col-span-2'}`} onFiles={addFiles}><Upload className="h-4 w-4" />Datei wählen</UploadButton>
              {type === 'in' && (
                <button type="button" className="btn-secondary col-span-2 border-dashed" onClick={() => setChoosing(true)}><FileText className="h-4 w-4" />{chosen ? 'Andere Rechnung auswählen' : 'Aus Rechnungen auswählen'}</button>
              )}
            </div>
          </div>

          <Field label="Notiz (optional)">
            <textarea className="input" rows={2} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>

          {linked && linked.paid >= linked.gross && <p className="text-sm text-amber-300">Rechnung {linked.number} ist schon vollständig als bezahlt gebucht.</p>}
          {duplicate && <p className="text-sm text-amber-300">Am {formatDate(date)} gibt es schon eine Buchung über {formatEuro(duplicate.amount)}: {duplicate.description}</p>}
          <ErrorText>{error}</ErrorText>
          <div className="flex gap-3">
            {id && <button type="button" className="btn-danger" disabled={busy} onClick={remove}><Trash2 className="h-4 w-4" />Löschen</button>}
            <button className="btn-primary flex-1" disabled={busy}>{busy ? 'Speichert …' : 'Speichern'}</button>
          </div>
        </form>
      </Modal>
      {choosing && (
        <InvoicePicker
          invoices={invoices}
          onClose={() => setChoosing(false)}
          onPick={(value) => {
            pickInvoice(value);
            setChoosing(false);
          }}
        />
      )}
      {photos && (
        <Scanner
          initial={photos}
          onClose={() => setPhotos(null)}
          onDone={(pdf) => {
            setPhotos(null);
            addFiles([pdf]);
          }}
        />
      )}
    </>
  );
}

function InvoicePicker({ invoices, onPick, onClose }: { invoices: Invoice[]; onPick: (id: string) => void; onClose: () => void }) {
  return (
    <Modal title="Rechnung auswählen" onClose={onClose}>
      {invoices.length === 0 ? <p className="text-sm text-stone-300">Es gibt noch keine abgeschlossene Rechnung. Schreib eine unter „Rechnungen“ oder lade dort eine hoch.</p> : (
        <ul className="divide-y divide-white/5 border-y border-white/5">
          {invoices.map((i) => (
            <li key={i.id}>
              <button type="button" onClick={() => onPick(i.id)} className="flex w-full items-center justify-between gap-4 py-3 text-left text-sm hover:bg-white/[0.03]">
                <span className="min-w-0"><span className="block truncate">{i.customer_name}</span><span className="text-xs tabular-nums text-stone-400">{i.number} · {formatDate(i.date)}</span></span>
                <span className="shrink-0 text-right tabular-nums">{formatEuro(i.gross)}{i.paid >= i.gross ? <span className="block text-xs text-emerald-400">Bezahlt</span> : i.paid > 0 && <span className="block text-xs text-amber-300">Noch {formatEuro(i.gross - i.paid)} offen</span>}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

function FileRow({ name, href, onRemove }: { name: string; href?: string; onRemove: () => void }) {
  return (
    <li className="flex items-center rounded-lg bg-white/5 pl-3.5 text-sm">
      {href ? (
        <a href={href} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate py-2.5 underline decoration-white/20 underline-offset-4">{name}</a>
      ) : (
        <span className="min-w-0 flex-1 truncate py-2.5">{name}</span>
      )}
      <button type="button" aria-label={`${name} entfernen`} onClick={onRemove} className="p-3 text-stone-400 hover:text-red-400"><X className="h-4 w-4" /></button>
    </li>
  );
}
