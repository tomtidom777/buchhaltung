// Holt den Text aus PDFs und Fotos. Läuft komplett auf diesem Rechner, nichts geht an fremde Dienste.
// Ergebnis: ein oder mehrere Lesedurchgänge. Jeder besteht aus Zeilen von oben nach unten
// mit ihren Textblöcken [{ x, text }]. Fotos werden mehrfach gelesen, damit Fehler auffallen.
import { createRequire } from 'node:module';
import path from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import sharp from 'sharp';
import { createWorker } from 'tesseract.js';
import { env } from '../env.js';

const require = createRequire(import.meta.url);
const langPath = path.join(path.dirname(require.resolve('@tesseract.js-data/deu/package.json')), '4.0.0');
// Schriften für PDFs, die Standardschriften wie Helvetica nur nennen, statt sie mitzubringen
const standardFontDataUrl = `${path.join(path.dirname(require.resolve('pdfjs-dist/package.json')), 'standard_fonts').replaceAll('\\', '/')}/`;
const MAX_PAGES = 3;
const IDLE_MS = 2 * 60 * 1000;

let worker = null;
let idleTimer = null;
let queue = Promise.resolve();

/** Immer nur ein Beleg gleichzeitig, und der Speicher wird nach kurzer Pause wieder frei. */
export function readText(buffer, mime) {
  const job = queue.then(() => (mime === 'application/pdf' ? readPdf(buffer) : recognize(buffer)));
  queue = job.catch(() => {});
  return job;
}

const openPdf = (buffer) => getDocument({ data: new Uint8Array(buffer), verbosity: 0, isEvalSupported: false, standardFontDataUrl });

/** Zeichnet eine PDF-Seite als PNG, die längere Seite wird höchstens maxSide groß. */
async function drawPage(page, maxSide) {
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: Math.min(maxSide / Math.max(base.width, base.height), 4) });
  const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
  await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport }).promise;
  return canvas.toBuffer('image/png');
}

/** Erste Seite eines PDFs als Bild. Handys können PDFs nicht innerhalb einer Seite anzeigen. */
export async function previewPdf(buffer) {
  const task = openPdf(buffer);
  try {
    return await drawPage(await (await task.promise).getPage(1), 1200);
  } finally {
    await task.destroy();
  }
}

async function readPdf(buffer) {
  const task = openPdf(buffer);
  try {
    const doc = await task.promise;
    const pages = [];
    for (let n = 1; n <= Math.min(doc.numPages, MAX_PAGES); n++) {
      const page = await doc.getPage(n);
      let passes = [groupItems((await page.getTextContent()).items)];
      if (passes[0].reduce((sum, l) => sum + l.text.length, 0) < 30) {
        // Gescannte Seite ohne Textebene: als Bild lesen
        passes = await recognize(await drawPage(page, 2200));
      }
      pages.push(passes);
    }
    const count = Math.max(...pages.map((passes) => passes.length));
    return Array.from({ length: count }, (_, i) => pages.flatMap((passes) => passes[i] ?? passes[0]));
  } finally {
    await task.destroy();
  }
}

/** Fasst einzelne Textstücke zu Zeilen und Blöcken zusammen. Große Lücken trennen Blöcke. */
function groupItems(items) {
  const rows = [];
  for (const item of items) {
    if (!item.str.trim()) continue;
    const size = Math.hypot(item.transform[0], item.transform[1]) || item.height || 10;
    const part = { x: item.transform[4], end: item.transform[4] + item.width, y: item.transform[5], size, text: item.str };
    const row = rows.find((r) => Math.abs(r.y - part.y) < Math.min(r.size, size) * 0.35);
    if (row) row.parts.push(part);
    else rows.push({ y: part.y, size, parts: [part] });
  }
  rows.sort((a, b) => b.y - a.y);
  return rows.map((row) => {
    const blocks = [];
    for (const part of row.parts.sort((a, b) => a.x - b.x)) {
      const last = blocks.at(-1);
      if (last && part.x - last.end < part.size * 1.2) {
        last.text += (part.x - last.end > part.size * 0.15 && !last.text.endsWith(' ') ? ' ' : '') + part.text;
        last.end = part.end;
      } else blocks.push({ x: part.x, end: part.end, text: part.text });
    }
    return toLine(blocks);
  });
}

const toLine = (blocks) => {
  const clean = blocks.map(({ x, text }) => ({ x, text: text.replace(/\s+/g, ' ').trim() })).filter((b) => b.text);
  return { blocks: clean, text: clean.map((b) => b.text).join('  ') };
};

/** Schieflage in Grad: beim richtigen Winkel liegen Textzeilen und Zwischenräume am klarsten getrennt. */
function findSkew(data, width, height) {
  const points = [];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (data[y * width + x] < 150) points.push([x, y]);
  const step = Math.ceil(points.length / 40000) || 1;
  const score = (degrees) => {
    const tan = Math.tan((degrees * Math.PI) / 180);
    const rows = new Float64Array(height + width);
    for (let i = 0; i < points.length; i += step) rows[Math.round(points[i][1] - points[i][0] * tan + width / 2)]++;
    return rows.reduce((sum, n) => sum + n * n, 0);
  };
  const best = (from, to, by) => {
    let result = [0, -1];
    for (let d = from; d <= to + 1e-9; d += by) {
      const value = score(d);
      if (value > result[1]) result = [d, value];
    }
    return result[0];
  };
  const coarse = best(-12, 12, 1);
  return best(coarse - 1, coarse + 1, 0.1);
}

/** Dreht nach Kameralage, gleicht Schatten aus, schneidet auf das Papier zu und richtet die Zeilen waagerecht aus. */
async function prepare(buffer) {
  const upright = await sharp(buffer, { limitInputPixels: 80e6 }).rotate().flatten({ background: '#fff' }).greyscale()
    .resize({ width: 1800, height: 3200, fit: 'inside' }).toColourspace('b-w').raw().toBuffer({ resolveWithObject: true });
  const { data, info } = upright;
  const raw = (i) => ({ raw: { width: i.width, height: i.height, channels: 1 } });
  // Papierhelligkeit schätzen (Schrift herausgefiltert) und das Bild durch sie teilen
  const small = await sharp(data, raw(info)).resize(Math.max(8, Math.round(info.width / 8))).median(9).blur(6)
    .toColourspace('b-w').raw().toBuffer({ resolveWithObject: true });
  const paper = await sharp(small.data, raw(small.info)).resize(info.width, info.height, { fit: 'fill' }).toColourspace('b-w').raw().toBuffer();
  for (let i = 0; i < data.length; i++) data[i] = Math.min(255, (data[i] * 245) / Math.max(paper[i], 40));
  const tiny = await sharp(data, raw(info)).resize(Math.min(700, info.width)).toColourspace('b-w').raw().toBuffer({ resolveWithObject: true });
  const skew = findSkew(tiny.data, tiny.info.width, tiny.info.height);
  return sharp(data, raw(info)).rotate(-skew, { background: '#fff' }).extend({ top: 20, bottom: 20, left: 20, right: 20, background: '#fff' }).png().toBuffer();
}

async function recognize(buffer) {
  clearTimeout(idleTimer);
  worker ??= await createWorker('deu', 1, { langPath, cachePath: env.dataDir, cacheMethod: 'none', gzip: true });
  try {
    const image = await prepare(buffer);
    const { width } = await sharp(image).metadata();
    // Spalten- und Blockmodus lesen unterschiedlich gut, ebenso verschiedene Größen und weichere Kanten.
    const attempts = [
      ['4', image],
      ['6', await sharp(image).blur(0.8).png().toBuffer()],
      ['6', await sharp(image).resize(Math.round(width * 0.7)).sharpen().png().toBuffer()],
    ];
    const passes = [];
    for (const [mode, variant] of attempts) {
      await worker.setParameters({ tessedit_pageseg_mode: mode, preserve_interword_spaces: '1', user_defined_dpi: '300' });
      const { data } = await worker.recognize(variant, {}, { text: true });
      passes.push(data.text.split('\n').filter((l) => l.trim())
        .map((l) => toLine([...l.matchAll(/\S+(?: \S+)*/g)].map((m) => ({ x: m.index, text: m[0] })))));
    }
    return passes;
  } finally {
    idleTimer = setTimeout(() => {
      worker?.terminate();
      worker = null;
    }, IDLE_MS).unref();
  }
}
