import { useMemo, useState } from 'react';
import { ChevronRight, FileDown, FileText, Hourglass, Paperclip, Plus, Search, Upload } from 'lucide-react';
import type { PageProps } from '../App';
import type { Entry } from '../lib/api';
import { creditBalance, formatDate, formatEuro, sumOf } from '../lib/money';
import { Empty, RECEIPT_TYPES, UploadButton } from './ui';
import Scanner, { canScan, ScanButton } from './Scanner';
import Credits from './Credits';
import ImportForm from './ImportForm';
import EntryDetail from './EntryDetail';
import ReportDialog from './ReportDialog';
import EntryForm, { type EntryDraft } from './EntryForm';

const FILTERS = [['all', 'Alle'], ['in', 'Einnahmen'], ['out', 'Ausgaben']] as const;

export default function Entries(props: PageProps) {
  const { entries, creditUses, settings } = props.data;
  const [filter, setFilter] = useState<'all' | 'in' | 'out'>('all');
  const [year, setYear] = useState('');
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<Entry | EntryDraft | null>(null);
  const [viewingId, setViewingId] = useState<string | null>(null);
  const [reporting, setReporting] = useState(false);
  const [showCredits, setShowCredits] = useState(false);
  const viewing = entries.find((e) => e.id === viewingId);
  const [receipts, setReceipts] = useState<{ files: File[]; index: number; own?: boolean } | null>(null);
  const [photos, setPhotos] = useState<File[] | null>(null);
  const nextReceipt = () => setReceipts((r) => (r && r.index + 1 < r.files.length ? { files: r.files, index: r.index + 1 } : null));
  const position = receipts && receipts.files.length > 1 ? ` (${receipts.index + 1} von ${receipts.files.length})` : '';

  const balance = settings.opening_balance + sumOf(entries, 'in') - sumOf(entries, 'out');
  const credit = creditBalance(entries, creditUses);
  const years = useMemo(() => [...new Set(entries.map((e) => e.date.slice(0, 4)))].sort().reverse(), [entries]);
  const inYear = entries.filter((e) => !year || e.date.startsWith(year));
  const needle = query.trim().toLowerCase();
  const shown = inYear.filter((e) => {
    if (filter !== 'all' && e.type !== filter) return false;
    const haystack = [e.description, e.note, e.invoice_number ?? '', e.credit_customer_name ?? '', formatEuro(e.amount), ...e.attachments.map((a) => a.name)];
    return !needle || haystack.join(' ').replace(/\u00a0/g, ' ').toLowerCase().includes(needle);
  });

  return (
    <>
      <section className="mb-8 grid grid-cols-2 gap-x-6 gap-y-5 sm:flex sm:items-end sm:gap-12">
        <div className="col-span-2 sm:mr-auto">
          <h1 className="text-sm text-stone-400">Aktueller Stand</h1>
          <div className={`mt-1 text-4xl font-light tabular-nums tracking-tight sm:text-5xl ${balance < 0 ? 'text-red-400' : ''}`}>{formatEuro(balance)}</div>
          {credit > 0 && (
            <button onClick={() => setShowCredits(true)} className="-mx-2 mt-2 inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-sm text-stone-300 hover:bg-white/5">
              <span>davon Guthaben <span className="tabular-nums text-amber-300">{formatEuro(credit)}</span>, ohne Guthaben <span className="tabular-nums">{formatEuro(balance - credit)}</span></span>
              <ChevronRight className="h-4 w-4 shrink-0 text-stone-500" />
            </button>
          )}
        </div>
        <div>
          <div className="text-sm text-stone-400">Einnahmen{year && ` ${year}`}</div>
          <div className="mt-1 text-lg tabular-nums text-emerald-400">{formatEuro(sumOf(inYear, 'in'))}</div>
        </div>
        <div>
          <div className="text-sm text-stone-400">Ausgaben{year && ` ${year}`}</div>
          <div className="mt-1 text-lg tabular-nums text-stone-200">{formatEuro(sumOf(inYear, 'out'))}</div>
        </div>
      </section>

      <div className="mb-5 grid grid-cols-2 gap-3 sm:flex">
        {canScan && <ScanButton className="btn-primary" label="Beleg scannen" onFiles={setPhotos} />}
        <UploadButton accept={RECEIPT_TYPES} className={canScan ? 'btn-secondary' : 'btn-primary col-span-2'} onFiles={(files) => setReceipts({ files, index: 0 })}>
          <Upload className="h-4 w-4" />{canScan ? 'Hochladen' : 'Beleg hochladen'}
        </UploadButton>
        <button className="btn-secondary" onClick={() => setEditing({ type: 'in' })}><Plus className="h-4 w-4" />Einnahme</button>
        <button className="btn-secondary" onClick={() => setEditing({ type: 'out' })}><Plus className="h-4 w-4" />Ausgabe</button>
        {entries.length > 0 && <button className="btn-secondary col-span-2 sm:ml-auto" onClick={() => setReporting(true)}><FileDown className="h-4 w-4" />Übersicht als PDF</button>}
      </div>

      {entries.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div className="flex rounded-lg border border-white/10 p-1" role="group" aria-label="Art">
            {FILTERS.map(([id, label]) => (
              <button
                key={id}
                aria-pressed={filter === id}
                onClick={() => setFilter(id)}
                className={`rounded-md px-3 py-1.5 text-sm ${filter === id ? 'bg-white/10 text-stone-100' : 'text-stone-400 hover:text-stone-200'}`}
              >
                {label}
              </button>
            ))}
          </div>
          {years.length > 1 && (
            <select aria-label="Zeitraum" className="input !w-auto !py-2" value={year} onChange={(e) => setYear(e.target.value)}>
              <option value="">Alle Jahre</option>
              {years.map((y) => <option key={y}>{y}</option>)}
            </select>
          )}
          <div className="relative min-w-[180px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-500" />
            <input type="search" aria-label="Buchungen durchsuchen" placeholder="Suchen" className="input !py-2 !pl-9" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
        </div>
      )}

      {entries.length === 0 && <Empty>Noch keine Buchungen. {canScan ? 'Scanne oben einen Beleg, lade eine Datei hoch' : 'Lade oben einen Beleg hoch'} oder trag eine Einnahme oder Ausgabe selbst ein.</Empty>}
      {entries.length > 0 && shown.length === 0 && <Empty>Keine Buchung passt zu dieser Auswahl.</Empty>}
      {shown.length > 0 && (
        <ul className="divide-y divide-white/5 border-y border-white/5">
          {shown.map((e) => (
            <li key={e.id}>
              <button onClick={() => setViewingId(e.id)} className="flex w-full items-center gap-4 py-3.5 text-left hover:bg-white/[0.03] sm:px-2">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px]">{e.description}</span>
                  <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-stone-400">
                    <span className="tabular-nums">{formatDate(e.date)}</span>
                    {e.invoice_number && <span className="inline-flex items-center gap-1"><FileText className="h-3 w-3" />{e.invoice_number}</span>}
                    {e.credit_customer_name && <span className="inline-flex items-center gap-1"><Hourglass className="h-3 w-3" />{e.credit_amount !== e.amount && `${formatEuro(e.credit_amount ?? 0)} `}Guthaben {e.credit_customer_name}</span>}
                    {e.attachments.length > 0 && (
                      <span className="inline-flex items-center gap-1"><Paperclip className="h-3 w-3" />{e.attachments.length} {e.attachments.length === 1 ? 'Anhang' : 'Anhänge'}</span>
                    )}
                  </span>
                </span>
                <span className={`shrink-0 tabular-nums ${e.type === 'in' ? 'text-emerald-400' : 'text-stone-200'}`}>
                  {e.type === 'in' ? '+' : '−'}{formatEuro(e.amount)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {receipts?.own && (
        <ImportForm
          {...props}
          key={`own-${receipts.index}`}
          file={receipts.files[receipts.index]}
          position={position}
          fromEntries
          onClose={() => setReceipts(null)}
          onSaved={nextReceipt}
        />
      )}
      {receipts && !receipts.own && (
        <EntryForm
          {...props}
          key={receipts.index}
          initial={{ type: 'out' }}
          file={receipts.files[receipts.index]}
          position={position}
          onOwnInvoice={() => setReceipts({ ...receipts, own: true })}
          onClose={() => setReceipts(null)}
          onSaved={nextReceipt}
        />
      )}
      {photos && (
        <Scanner
          initial={photos}
          onClose={() => setPhotos(null)}
          onDone={(pdf) => {
            setPhotos(null);
            setReceipts({ files: [pdf], index: 0 });
          }}
        />
      )}
      {showCredits && <Credits {...props} onClose={() => setShowCredits(false)} />}
      {reporting && <ReportDialog entries={entries} onClose={() => setReporting(false)} />}
      {viewing && (
        <EntryDetail
          entry={viewing}
          onClose={() => setViewingId(null)}
          onEdit={() => {
            setEditing(viewing);
            setViewingId(null);
          }}
        />
      )}
      {editing && <EntryForm {...props} initial={editing} onClose={() => setEditing(null)} />}
    </>
  );
}
