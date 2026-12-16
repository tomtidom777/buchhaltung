import { Pencil } from 'lucide-react';
import type { Entry } from '../lib/api';
import { formatDate, formatEuro } from '../lib/money';
import { Facts, InvoicePreview, Modal } from './ui';

export default function EntryDetail({ entry: e, onClose, onEdit }: { entry: Entry; onClose: () => void; onEdit: () => void }) {
  const url = (id: string) => `/api/attachments/${id}`;
  return (
    <Modal title={e.type === 'in' ? 'Einnahme' : 'Ausgabe'} onClose={onClose}>
      <div className="space-y-5">
        <div>
          <div className={`text-3xl font-light tabular-nums ${e.type === 'in' ? 'text-emerald-400' : ''}`}>{e.type === 'in' ? '+' : '−'}{formatEuro(e.amount)}</div>
          <p className="mt-1 break-words text-stone-300">{e.description}</p>
        </div>
        <Facts rows={[['Datum', formatDate(e.date)], ['Rechnung', e.invoice_number], ['Guthaben von', e.credit_customer_name], ['Davon Guthaben', e.credit_amount !== null && e.credit_amount !== e.amount && formatEuro(e.credit_amount)], ['Notiz', e.note]]} />
        {e.invoice_id && <InvoicePreview id={e.invoice_id} title={`Rechnung ${e.invoice_number}`} />}
        {e.attachments.length > 0 && (
          <div className="space-y-2">
            <h3 className="text-xs text-stone-400">Anhänge</h3>
            {e.attachments.map((a) => (
              <a key={a.id} href={url(a.id)} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-lg bg-white/5 text-sm hover:bg-white/10">
                {a.mime.startsWith('image/') && a.mime !== 'image/heic' && <img src={url(a.id)} alt="" loading="lazy" className="max-h-72 w-full bg-black/40 object-contain" />}
                <span className="block truncate px-3.5 py-2.5 underline decoration-white/20 underline-offset-4">{a.name}</span>
              </a>
            ))}
          </div>
        )}
        <button className="btn-primary w-full" onClick={onEdit}><Pencil className="h-4 w-4" />Bearbeiten</button>
      </div>
    </Modal>
  );
}
