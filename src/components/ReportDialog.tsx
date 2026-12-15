import { useState } from 'react';
import { Download } from 'lucide-react';
import type { Entry } from '../lib/api';
import { formatEuro, isoToday } from '../lib/money';
import { Field, Modal } from './ui';

const iso = (year: number, month: number, day: number) => {
  const d = new Date(year, month, day, 12);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Schnellauswahl. Tag 0 ist der letzte Tag des Vormonats. */
function presets(): [string, string, string][] {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  return [
    ['Dieser Monat', iso(y, m, 1), iso(y, m + 1, 0)],
    ['Letzter Monat', iso(y, m - 1, 1), iso(y, m, 0)],
    ['Dieses Jahr', iso(y, 0, 1), iso(y, 11, 31)],
    ['Letztes Jahr', iso(y - 1, 0, 1), iso(y - 1, 11, 31)],
  ];
}

const TYPES = [['all', 'Alles'], ['out', 'Ausgaben'], ['in', 'Einnahmen']] as const;
const sum = (list: Entry[], type: 'in' | 'out') => list.reduce((s, e) => (e.type === type ? s + e.amount : s), 0);

export default function ReportDialog({ entries, onClose }: { entries: Entry[]; onClose: () => void }) {
  const [from, setFrom] = useState(`${isoToday().slice(0, 4)}-01-01`);
  const [to, setTo] = useState(isoToday());
  const [type, setType] = useState<'all' | 'in' | 'out'>('all');

  const valid = Boolean(from && to && from <= to);
  const selected = entries.filter((e) => e.date >= from && e.date <= to && (type === 'all' || e.type === type));
  const choice = (active: boolean) => `rounded-md px-2 py-2 text-sm ${active ? 'bg-white/10 text-stone-100' : 'text-stone-400 hover:text-stone-200'}`;

  return (
    <Modal title="Übersicht als PDF" onClose={onClose} neverDirty>
      <div className="space-y-5">
        <div className="grid grid-cols-2 gap-2">
          {presets().map(([label, a, b]) => (
            <button key={label} type="button" aria-pressed={from === a && to === b} className={`btn-secondary ${from === a && to === b ? 'bg-white/10' : ''}`} onClick={() => { setFrom(a); setTo(b); }}>{label}</button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Von"><input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="Bis"><input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
        </div>
        <div className="grid grid-cols-3 gap-1 rounded-lg border border-white/10 p-1" role="group" aria-label="Inhalt">
          {TYPES.map(([id, label]) => <button key={id} type="button" aria-pressed={type === id} className={choice(type === id)} onClick={() => setType(id)}>{label}</button>)}
        </div>
        {valid ? (
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between"><dt className="text-stone-400">Buchungen</dt><dd className="tabular-nums">{selected.length}</dd></div>
            {type !== 'in' && <div className="flex justify-between"><dt className="text-stone-400">Ausgaben</dt><dd className="tabular-nums">{formatEuro(sum(selected, 'out'))}</dd></div>}
            {type !== 'out' && <div className="flex justify-between"><dt className="text-stone-400">Einnahmen</dt><dd className="tabular-nums text-emerald-400">{formatEuro(sum(selected, 'in'))}</dd></div>}
          </dl>
        ) : <p className="text-sm text-amber-300">Das Datum bei „Von“ muss vor dem Datum bei „Bis“ liegen.</p>}
        {valid ? (
          <a className="btn-primary w-full" href={`/api/export/uebersicht.pdf?from=${from}&to=${to}&type=${type}`}><Download className="h-4 w-4" />PDF herunterladen</a>
        ) : <button className="btn-primary w-full" disabled><Download className="h-4 w-4" />PDF herunterladen</button>}
      </div>
    </Modal>
  );
}
