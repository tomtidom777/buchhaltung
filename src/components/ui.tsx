import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ExternalLink, LoaderCircle, Sparkles, X } from 'lucide-react';
import { ApiError, errorText, pdfUrl } from '../lib/api';
import { dateToIso, formatDate } from '../lib/money';

export function Field({ label, hint, className = '', children }: { label: string; hint?: string; className?: string; children: ReactNode }) {
  return (
    <label className={`block min-w-0 ${className}`}>
      <span className="mb-1.5 block text-xs text-stone-400">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-stone-400">{hint}</span>}
    </label>
  );
}

/** Leistungsdatum als Kalenderfeld. Gespeichert wird Text, weil auf alten Rechnungen auch ein Zeitraum stehen kann. */
export function ServiceDateField({ value, onChange, className }: { value: string; onChange: (value: string) => void; className?: string }) {
  const iso = value ? dateToIso(value) : '';
  return (
    <Field label="Leistungsdatum" hint={value ? undefined : 'Leer: wie Rechnungsdatum'} className={className}>
      {iso === null
        ? <input className="input" maxLength={60} value={value} onChange={(e) => onChange(e.target.value)} />
        : <input className="input" type="date" value={iso} onChange={(e) => onChange(e.target.value && formatDate(e.target.value))} />}
    </Field>
  );
}

/** Liste „Bezeichnung: Wert“. Leere Werte werden weggelassen. */
export function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="space-y-2.5 text-sm empty:hidden">
      {rows.filter(([, value]) => value).map(([label, value]) => (
        <div key={label} className="flex justify-between gap-6">
          <dt className="shrink-0 text-stone-400">{label}</dt>
          <dd className="min-w-0 whitespace-pre-line break-words text-right tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Natives <dialog>: Escape, Fokus und Hintergrundsperre übernimmt der Browser. */
export function Modal({ title, wide, unsaved = false, neverDirty = false, onClose, children }: { title: string; wide?: boolean; unsaved?: boolean; neverDirty?: boolean; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const dirty = useRef(unsaved);
  useEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
    (dialog.querySelector<HTMLElement>('[data-autofocus]') ?? dialog).focus();
    // Der Scanner kann über einem anderen Dialog liegen, dann bleibt der Hintergrund gesperrt.
    const { overflow } = document.documentElement.style;
    document.documentElement.style.overflow = 'hidden';
    return () => {
      document.documentElement.style.overflow = overflow;
    };
  }, []);
  const requestClose = () => {
    if (!dirty.current || window.confirm('Nicht gespeicherte Änderungen verwerfen?')) onClose();
  };
  return (
    <dialog
      ref={ref}
      tabIndex={-1}
      onInput={() => {
        dirty.current = !neverDirty;
      }}
      aria-label={title}
      onCancel={(e) => {
        // Auch die Dateiauswahl löst „cancel“ aus, das soll den Dialog nicht schließen.
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        requestClose();
      }}
      className={`m-0 mt-auto outline-none max-h-[94dvh] w-full max-w-none overflow-y-auto rounded-t-2xl border border-white/10 bg-[#141312] p-0 text-stone-100 backdrop:bg-black/70 sm:m-auto sm:rounded-2xl ${wide ? 'sm:max-w-3xl' : 'sm:max-w-lg'}`}
    >
      <div className="sticky top-0 z-10 flex items-center justify-between border-b border-white/5 bg-[#141312] px-5 py-3">
        <h2 className="text-lg font-light">{title}</h2>
        <button type="button" onClick={requestClose} aria-label="Schließen" className="-mr-2 rounded-lg p-2.5 text-stone-400 hover:text-stone-100">
          <X className="h-5 w-5" />
        </button>
      </div>
      <div className="px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-5">{children}</div>
    </dialog>
  );
}

export const RECEIPT_TYPES = 'application/pdf,image/jpeg,image/png,image/webp';

/** Dateiauswahl als Knopf. Auf dem Handy bietet der Browser dabei auch die Kamera an. */
export function UploadButton({ accept, camera, className, onFiles, children }: { accept: string; camera?: boolean; className: string; onFiles: (files: File[]) => void; children: ReactNode }) {
  return (
    <label className={`${className} cursor-pointer focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-stone-400`}>
      {children}
      <input
        type="file"
        multiple
        accept={accept}
        capture={camera ? 'environment' : undefined}
        className="sr-only"
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          if (files.length) onFiles(files);
        }}
      />
    </label>
  );
}

/** Zeigt die erste Seite einer Rechnung. Antippen öffnet das ganze PDF. */
export function InvoicePreview({ id, title, children }: { id: string; title: string; children?: ReactNode }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [id]);
  return (
    <div className="overflow-hidden rounded-lg bg-white/5 text-sm">
      <a href={pdfUrl(id)} target="_blank" rel="noreferrer" aria-label={`${title} öffnen`} className="block">
        {!failed && <img src={`/api/invoices/${id}/vorschau.png`} alt={`Vorschau ${title}`} onError={() => setFailed(true)} className="h-72 w-full bg-black/40 object-contain" />}
        <span className="flex items-center gap-2 px-3.5 py-2.5"><span className="min-w-0 flex-1 truncate underline decoration-white/20 underline-offset-4">{title}</span><ExternalLink className="h-4 w-4 shrink-0 text-stone-400" /></span>
      </a>
      {children}
    </div>
  );
}

/** Fehlt der Endpunkt, ist die Oberfläche neuer als der laufende Server. */
export const scanError = (err: unknown) =>
  err instanceof ApiError && err.status === 404
    ? 'Es läuft noch eine ältere Version der App. Bitte start.bat noch einmal starten.'
    : `${errorText(err)} Bitte trag die Angaben selbst ein.`;

export function ScanStatus({ status, message }: { status: 'reading' | 'done' | 'failed'; message?: string }) {
  return (
    <p role="status" className="flex items-center gap-2.5 rounded-lg bg-white/5 px-3.5 py-2.5 text-sm text-stone-300">
      {status === 'reading' && <><LoaderCircle className="h-4 w-4 shrink-0 animate-spin" />Beleg wird gelesen …</>}
      {status === 'done' && <><Sparkles className="h-4 w-4 shrink-0" />Automatisch ausgefüllt. Bitte kurz prüfen.</>}
      {status === 'failed' && (message || 'Auf dem Beleg war nichts Verwertbares zu erkennen. Bitte trag die Angaben selbst ein.')}
    </p>
  );
}

export function useObjectUrl(file: Blob | undefined) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!file) return setUrl(undefined);
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);
  return url;
}

export const ErrorText = ({ children }: { children: ReactNode }) =>
  children ? <p role="alert" className="rounded-lg bg-red-500/10 px-3.5 py-2.5 text-sm text-red-300">{children}</p> : null;

export const Empty = ({ children }: { children: ReactNode }) => (
  <p className="rounded-xl border border-dashed border-white/10 px-6 py-12 text-center text-sm text-stone-400">{children}</p>
);
