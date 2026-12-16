import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { Camera, LoaderCircle, RotateCw, Trash2 } from 'lucide-react';
import { isoToday, formatDate } from '../lib/money';
import { brighten, findPaper, fullImage, isUsable, makePdf, rotateCorners, straighten, type Corners, type Pixels } from '../lib/scanner';
import { ErrorText, Modal, UploadButton, useObjectUrl } from './ui';

const PHOTO_TYPES = 'image/jpeg,image/png,image/webp';
/** Größere Fotos bringen für Schrift nichts mehr und kosten auf dem Handy viel Speicher. */
const MAX_PHOTO = 3000;
const PREVIEW = 400;

interface Photo { file: File; width: number; height: number; corners: Corners; found: boolean; clean: boolean }
interface Page extends Photo { id: number; jpeg: Blob; size: { width: number; height: number } }

/** Scannen gibt es nur auf Handy und Tablet. Am PC wäre es dasselbe wie eine Datei auszuwählen. */
export const canScan = window.matchMedia('(pointer: coarse)').matches;

/** Öffnet auf dem Handy direkt die Kamera. */
export function ScanButton({ className, onFiles, label = 'Scannen' }: { className: string; onFiles: (files: File[]) => void; label?: string }) {
  return <UploadButton accept={PHOTO_TYPES} camera className={className} onFiles={onFiles}><Camera className="h-4 w-4" />{label}</UploadButton>;
}

async function readPixels(file: File, maxSide: number): Promise<Pixels & { scale: number }> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(image.naturalWidth * scale);
    canvas.height = Math.round(image.naturalHeight * scale);
    const context = canvas.getContext('2d', { willReadFrequently: true })!;
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    return { data, width: canvas.width, height: canvas.height, scale };
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function openPhoto(file: File): Promise<Photo> {
  const small = await readPixels(file, PREVIEW);
  const corners = findPaper(small);
  return { file, width: small.width, height: small.height, corners: corners ?? fullImage(small.width, small.height), found: Boolean(corners), clean: true };
}

async function develop(photo: Photo): Promise<Pick<Page, 'jpeg' | 'size'>> {
  const full = await readPixels(photo.file, MAX_PHOTO);
  const factor = full.width / photo.width;
  const result = straighten(full, photo.corners.map((p) => ({ x: p.x * factor, y: p.y * factor })) as Corners);
  if (photo.clean) brighten(result);
  const canvas = document.createElement('canvas');
  canvas.width = result.width;
  canvas.height = result.height;
  const context = canvas.getContext('2d')!;
  const image = context.createImageData(result.width, result.height);
  image.data.set(result.data);
  context.putImageData(image, 0, 0);
  const jpeg = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
  if (!jpeg) throw new Error('JPEG fehlgeschlagen');
  return { jpeg, size: { width: result.width, height: result.height } };
}

let nextId = 0;

/** Vom Foto zum PDF: Ränder prüfen, weitere Seiten aufnehmen, fertig. Es verlässt nichts das Gerät, bis gespeichert wird. */
export default function Scanner({ initial, onClose, onDone }: { initial: File[]; onClose: () => void; onDone: (pdf: File) => void }) {
  const [queue, setQueue] = useState(initial);
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [pages, setPages] = useState<Page[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (photo || !queue.length) return;
    let active = true;
    openPhoto(queue[0]).then((next) => active && setPhoto(next), () => {
      if (!active) return;
      setError('Dieses Foto lässt sich nicht öffnen.');
      setQueue((q) => q.slice(1));
    });
    return () => {
      active = false;
    };
  }, [photo, queue]);

  const closePhoto = () => {
    if (editingId === null) setQueue((q) => q.slice(1));
    setEditingId(null);
    setPhoto(null);
  };
  const accept = async () => {
    if (!photo) return;
    setBusy(true);
    setError('');
    // Kurz warten, damit „Wird bearbeitet“ zu sehen ist, bevor gerechnet wird
    await new Promise((resolve) => setTimeout(resolve, 30));
    try {
      const page = { ...photo, ...(await develop(photo)), id: editingId ?? nextId++ };
      setPages((list) => (editingId === null ? [...list, page] : list.map((p) => (p.id === editingId ? page : p))));
      closePhoto();
    } catch {
      setError('Das Foto konnte nicht bearbeitet werden. Bitte nimm es noch einmal auf.');
    }
    setBusy(false);
  };
  const finish = async () => {
    setBusy(true);
    const pdf = makePdf(await Promise.all(pages.map(async (p) => ({ ...p.size, jpeg: new Uint8Array(await p.jpeg.arrayBuffer()) }))));
    onDone(new File([pdf], `Scan ${formatDate(isoToday())}.pdf`, { type: 'application/pdf' }));
  };
  const addPhotos = (files: File[]) => {
    setError('');
    setQueue((q) => [...q, ...files]);
  };

  return (
    <Modal unsaved title={photo ? (editingId === null ? `Seite ${pages.length + 1}` : 'Seite bearbeiten') : 'Scannen'} onClose={onClose}>
      <div className="space-y-4">
        {photo && (
          <>
            <p className="text-sm text-stone-300">{photo.found ? 'Ränder erkannt. Zieh an den Ecken, falls etwas nicht passt.' : 'Das Blatt war nicht eindeutig zu erkennen. Zieh die vier Ecken an den Rand des Blatts.'}</p>
            <CropView photo={photo} onChange={(corners) => setPhoto({ ...photo, corners })} />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="flex items-center gap-2.5 text-sm">
                <input type="checkbox" className="h-4 w-4 accent-stone-200" checked={photo.clean} onChange={(e) => setPhoto({ ...photo, clean: e.target.checked })} />
                Schatten entfernen
              </label>
              <span className="text-xs text-stone-400">Drehen geht im nächsten Schritt.</span>
            </div>
            <ErrorText>{error}</ErrorText>
            <div className="grid grid-cols-2 gap-3">
              <button type="button" className="btn-secondary" disabled={busy} onClick={closePhoto}>{editingId === null ? 'Verwerfen' : 'Abbrechen'}</button>
              <button type="button" className="btn-primary" disabled={busy} onClick={accept}>{busy ? 'Wird bearbeitet …' : 'Übernehmen'}</button>
            </div>
          </>
        )}
        {!photo && queue.length > 0 && <p role="status" className="flex items-center justify-center gap-2.5 py-16 text-sm text-stone-300"><LoaderCircle className="h-4 w-4 animate-spin" />Blatt wird gesucht …</p>}
        {!photo && !queue.length && (
          <>
            {pages.length > 0 ? (
              <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {pages.map((p, i) => (
                  <PageCard
                    key={p.id}
                    page={p}
                    number={i + 1}
                    onEdit={() => {
                      setEditingId(p.id);
                      setPhoto(p);
                    }}
                    onRotate={async () => {
                      setBusy(true);
                      const turned = { ...p, corners: rotateCorners(p.corners) };
                      const next = { ...turned, ...(await develop(turned)) };
                      setPages((list) => list.map((x) => (x.id === p.id ? next : x)));
                      setBusy(false);
                    }}
                    onRemove={() => setPages(pages.filter((x) => x.id !== p.id))}
                    busy={busy}
                  />
                ))}
              </ul>
            ) : <p className="py-8 text-center text-sm text-stone-400">Noch keine Seite aufgenommen.</p>}
            <ErrorText>{error}</ErrorText>
            <div className="grid grid-cols-2 gap-3">
              <ScanButton className="btn-secondary" label={pages.length ? 'Weitere Seite' : 'Foto aufnehmen'} onFiles={addPhotos} />
              <button type="button" className="btn-primary" disabled={busy || !pages.length} onClick={finish}>Fertig{pages.length > 1 && ` (${pages.length} Seiten)`}</button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

function PageCard({ page, number, busy, onEdit, onRotate, onRemove }: { page: Page; number: number; busy: boolean; onEdit: () => void; onRotate: () => void; onRemove: () => void }) {
  const url = useObjectUrl(page.jpeg);
  return (
    <li className="overflow-hidden rounded-lg border border-white/10">
      <button type="button" onClick={onEdit} disabled={busy} aria-label={`Seite ${number} bearbeiten`} className="block w-full bg-black/40">
        {url && <img src={url} alt={`Seite ${number}`} className="h-44 w-full object-contain" />}
      </button>
      <div className="flex items-center justify-between pl-3 text-xs text-stone-400">
        Seite {number}
        <span className="flex">
          <button type="button" aria-label={`Seite ${number} drehen`} disabled={busy} onClick={onRotate} className="p-3 hover:text-stone-100"><RotateCw className="h-4 w-4" /></button>
          <button type="button" aria-label={`Seite ${number} löschen`} disabled={busy} onClick={onRemove} className="p-3 hover:text-red-400"><Trash2 className="h-4 w-4" /></button>
        </span>
      </div>
    </li>
  );
}

/** Foto mit vier ziehbaren Ecken. */
function CropView({ photo, onChange }: { photo: Photo; onChange: (corners: Corners) => void }) {
  const url = useObjectUrl(photo.file);
  const svg = useRef<SVGSVGElement>(null);
  const { width, height, corners } = photo;
  // Das Foto wird verkleinert gezeigt, die Griffe sollen trotzdem fingergroß sein.
  const [unit, setUnit] = useState(1);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => entry.contentRect.width && setUnit(width / entry.contentRect.width));
    observer.observe(svg.current!);
    return () => observer.disconnect();
  }, [width]);

  const drag = (index: number) => (e: PointerEvent<SVGCircleElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const box = svg.current!.getBoundingClientRect();
    const limit = (value: number, max: number) => Math.min(Math.max(value, 0), max);
    const point = { x: limit((e.clientX - box.left) * (width / box.width), width), y: limit((e.clientY - box.top) * (height / box.height), height) };
    const next = corners.map((c, i) => (i === index ? point : c)) as Corners;
    if (isUsable(next)) onChange(next);
  };
  return (
    <div className="flex justify-center rounded-lg bg-black/40 p-4">
      <div className="relative">
        {/* Eigene Größe statt der Bildgröße, damit Foto und Ecken immer genau übereinander liegen */}
        <img src={url} alt="Aufgenommenes Foto" draggable={false} style={{ aspectRatio: `${width} / ${height}` }} className="block max-h-[52dvh] max-w-full select-none" />
        <svg ref={svg} viewBox={`0 0 ${width} ${height}`} className="absolute inset-0 h-full w-full overflow-visible">
          <path fillRule="evenodd" d={`M0 0H${width}V${height}H0Z M${corners.map((c) => `${c.x} ${c.y}`).join('L')}Z`} fill="#000" opacity="0.5" />
          <polygon points={corners.map((c) => `${c.x},${c.y}`).join(' ')} fill="none" stroke="#fcd34d" strokeWidth={2 * unit} />
          {corners.map((c, i) => (
            <g key={i}>
              <circle cx={c.x} cy={c.y} r={9 * unit} fill="#fcd34d" stroke="#141312" strokeWidth={2 * unit} />
              <circle
                data-corner={i}
                cx={c.x}
                cy={c.y}
                r={24 * unit}
                fill="transparent"
                className="cursor-grab touch-none"
                onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
                onPointerMove={drag(i)}
              />
            </g>
          ))}
        </svg>
      </div>
    </div>
  );
}
