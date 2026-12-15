// Dokumenten-Scanner: findet das Blatt auf einem Foto, zieht es gerade und macht aus den Seiten ein PDF.
// Reine Rechenfunktionen ohne Browser, damit sie sich testen lassen. Alles läuft auf dem eigenen Gerät.
export interface Point { x: number; y: number }
/** Oben links, oben rechts, unten rechts, unten links */
export type Corners = [Point, Point, Point, Point];
/** Wie ImageData: vier Werte (RGBA) je Bildpunkt */
export interface Pixels { data: Uint8ClampedArray; width: number; height: number }

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const cross = (o: Point, a: Point, b: Point) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
const areaOf = (points: Point[]) => Math.abs(points.reduce((sum, p, i) => {
  const q = points[(i + 1) % points.length];
  return sum + p.x * q.y - q.x * p.y;
}, 0)) / 2;

export const fullImage = (width: number, height: number): Corners => [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }];

/** Dreht das Ergebnis um 90 Grad im Uhrzeigersinn. */
export const rotateCorners = ([a, b, c, d]: Corners): Corners => [d, a, b, c];

/** Nur ein Viereck ohne Knick oder Überschneidung lässt sich gerade ziehen. */
export const isUsable = (c: Corners) => {
  const turns = c.map((p, i) => cross(p, c[(i + 1) % 4], c[(i + 2) % 4]));
  return turns.every((t) => t > 0) && areaOf(c) > 100;
};

function convexHull(points: Point[]): Point[] {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const half = (list: Point[]) => {
    const out: Point[] = [];
    for (const p of list) {
      while (out.length > 1 && cross(out[out.length - 2], out[out.length - 1], p) <= 0) out.pop();
      out.push(p);
    }
    return out.slice(0, -1);
  };
  return [...half(sorted), ...half(sorted.reverse())];
}

/** Das größte Viereck aus Punkten der Hülle. */
function largestQuad(hull: Point[]): Point[] | null {
  // Kaum sichtbare Ecken weglassen, bis die Suche schnell ist
  const h = [...hull];
  while (h.length > 24) {
    const loss = h.map((p, i) => Math.abs(cross(h[(i + h.length - 1) % h.length], p, h[(i + 1) % h.length])));
    h.splice(loss.indexOf(Math.min(...loss)), 1);
  }
  let best: Point[] | null = null;
  let bestArea = 0;
  for (let a = 0; a < h.length - 3; a++) for (let b = a + 1; b < h.length - 2; b++) for (let c = b + 1; c < h.length - 1; c++) for (let d = c + 1; d < h.length; d++) {
    const quad = [h[a], h[b], h[c], h[d]];
    const area = areaOf(quad);
    if (area > bestArea) [best, bestArea] = [quad, area];
  }
  return best;
}

/** Im Uhrzeigersinn, beginnend mit der Ecke, die am ehesten oben links liegt. */
function order(quad: Point[]): Corners {
  const cx = quad.reduce((s, p) => s + p.x, 0) / 4;
  const cy = quad.reduce((s, p) => s + p.y, 0) / 4;
  const sorted = [...quad].sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
  const sums = sorted.map((p) => p.x + p.y);
  const first = sums.indexOf(Math.min(...sums));
  return [0, 1, 2, 3].map((i) => sorted[(first + i) % 4]) as Corners;
}

/** Zusammenhängende helle Flächen. Liefert von jeder großen Fläche die Randpunkte und die Größe. */
function brightRegions(mask: Uint8Array, width: number, minSize: number) {
  const seen = new Uint8Array(mask.length);
  const regions: { size: number; border: Point[] }[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || seen[start]) continue;
    const stack = [start];
    const rows = new Map<number, [number, number]>();
    seen[start] = 1;
    let size = 0;
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % width;
      const y = (i - x) / width;
      size++;
      const row = rows.get(y);
      if (!row) rows.set(y, [x, x]);
      else if (x < row[0]) row[0] = x;
      else if (x > row[1]) row[1] = x;
      for (const n of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) {
        if (n >= 0 && n < mask.length && mask[n] && !seen[n]) {
          seen[n] = 1;
          stack.push(n);
        }
      }
    }
    if (size >= minSize) regions.push({ size, border: [...rows].flatMap(([y, [l, r]]) => [{ x: l, y }, { x: r + 1, y }, { x: l, y: y + 1 }, { x: r + 1, y: y + 1 }]) });
  }
  return regions;
}

/** Sucht das Blatt: eine große, helle, viereckige Fläche. null, wenn nichts eindeutig ist. */
export function findPaper({ data, width, height }: Pixels): Corners | null {
  const total = width * height;
  const grey = new Float32Array(total);
  for (let i = 0; i < total; i++) grey[i] = 0.3 * data[i * 4] + 0.59 * data[i * 4 + 1] + 0.11 * data[i * 4 + 2];
  // Leicht weichzeichnen, damit Maserung und Bildrauschen nicht stören
  const soft = new Uint8Array(total);
  const histogram = new Uint32Array(256);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let sum = 0;
    let n = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (x + dx < 0 || y + dy < 0 || x + dx >= width || y + dy >= height) continue;
      sum += grey[(y + dy) * width + x + dx];
      n++;
    }
    const value = Math.round(sum / n);
    soft[y * width + x] = value;
    histogram[value]++;
  }
  // Schwelle nach Otsu: trennt hell und dunkel am deutlichsten
  const all = histogram.reduce((s, n, v) => s + n * v, 0);
  let [below, belowSum, best, otsu] = [0, 0, -1, 128];
  for (let v = 0; v < 255; v++) {
    below += histogram[v];
    belowSum += histogram[v] * v;
    if (!below || below === total) continue;
    const gap = belowSum / below - (all - belowSum) / (total - below);
    const spread = below * (total - below) * gap * gap;
    if (spread > best) [best, otsu] = [spread, v];
  }
  let result: Point[] | null = null;
  let bestScore = 0;
  // Auf hellem Untergrund liegt das Papier erst über einer höheren Schwelle frei
  for (const threshold of [otsu, otsu + (255 - otsu) * 0.25, otsu + (255 - otsu) * 0.45, otsu + (255 - otsu) * 0.65]) {
    const mask = new Uint8Array(total);
    for (let i = 0; i < total; i++) mask[i] = soft[i] > threshold ? 1 : 0;
    for (const region of brightRegions(mask, width, total * 0.08)) {
      const hull = convexHull(region.border);
      const quad = largestQuad(hull);
      if (!quad) continue;
      const [quadArea, hullArea] = [areaOf(quad), areaOf(hull)];
      const square = quadArea / hullArea;
      const filled = region.size / hullArea;
      if (quadArea < total * 0.1 || quadArea > total * 0.97 || square < 0.88 || filled < 0.6) continue;
      const score = square * square * filled * Math.sqrt(quadArea / total);
      if (score > bestScore) [result, bestScore] = [quad, score];
    }
  }
  if (!result) return null;
  const corners = order(result);
  return isUsable(corners) ? corners : null;
}

/** Perspektive: rechnet Punkte des geraden Blatts (0 bis 1) auf das schräge Foto um. */
function projection([a, b, c, d]: Corners) {
  const [sx, sy] = [a.x - b.x + c.x - d.x, a.y - b.y + c.y - d.y];
  const [dx1, dx2, dy1, dy2] = [b.x - c.x, d.x - c.x, b.y - c.y, d.y - c.y];
  const det = dx1 * dy2 - dx2 * dy1;
  const g = (sx * dy2 - dx2 * sy) / det;
  const h = (dx1 * sy - sx * dy1) / det;
  return (u: number, v: number): Point => {
    const w = g * u + h * v + 1;
    return { x: ((b.x - a.x + g * b.x) * u + (d.x - a.x + h * d.x) * v + a.x) / w, y: ((b.y - a.y + g * b.y) * u + (d.y - a.y + h * d.y) * v + a.y) / w };
  };
}

/** Schneidet das Blatt aus und zieht es gerade. */
export function straighten(source: Pixels, corners: Corners, maxSide = 2200): Pixels {
  const [a, b, c, d] = corners;
  const rawWidth = Math.max(distance(a, b), distance(d, c));
  const rawHeight = Math.max(distance(a, d), distance(b, c));
  const scale = Math.min(1, maxSide / Math.max(rawWidth, rawHeight));
  const width = Math.max(1, Math.round(rawWidth * scale));
  const height = Math.max(1, Math.round(rawHeight * scale));
  const out = new Uint8ClampedArray(width * height * 4);
  const at = projection(corners);
  const { data } = source;
  for (let y = 0, o = 0; y < height; y++) for (let x = 0; x < width; x++, o += 4) {
    const p = at((x + 0.5) / width, (y + 0.5) / height);
    const px = Math.min(Math.max(p.x - 0.5, 0), source.width - 1);
    const py = Math.min(Math.max(p.y - 0.5, 0), source.height - 1);
    const x0 = Math.floor(px);
    const y0 = Math.floor(py);
    const [fx, fy] = [px - x0, py - y0];
    const i = (y0 * source.width + x0) * 4;
    const right = x0 + 1 < source.width ? 4 : 0;
    const down = y0 + 1 < source.height ? source.width * 4 : 0;
    for (let k = 0; k < 3; k++) {
      const top = data[i + k] * (1 - fx) + data[i + right + k] * fx;
      const bottom = data[i + down + k] * (1 - fx) + data[i + down + right + k] * fx;
      out[o + k] = top * (1 - fy) + bottom * fy;
    }
    out[o + 3] = 255;
  }
  return { data: out, width, height };
}

/** Gleicht Schatten und gelbes Licht aus: das Papier wird überall weiß, Schrift und Farben bleiben. */
export function brighten({ data, width, height }: Pixels): void {
  const cell = Math.max(8, Math.round(Math.max(width, height) / 40));
  const cols = Math.ceil(width / cell);
  const rows = Math.ceil(height / cell);
  for (let k = 0; k < 3; k++) {
    // Papierhelligkeit je Feld: fast der hellste Wert darin, Schrift ist dunkler und zählt nicht
    const paper = new Float32Array(cols * rows);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const values: number[] = [];
      for (let y = r * cell; y < Math.min((r + 1) * cell, height); y += 2) for (let x = c * cell; x < Math.min((c + 1) * cell, width); x += 2) values.push(data[(y * width + x) * 4 + k]);
      values.sort((a, b) => a - b);
      paper[r * cols + c] = values[Math.floor(values.length * 0.85)] ?? 255;
    }
    // Große dunkle Flächen wie Fotos oder Logos nicht zu Papier erklären
    const floor = [...paper].sort((a, b) => a - b)[Math.floor(paper.length * 0.9)] * 0.55;
    const smooth = paper.map((_, i) => {
      const [c, r] = [i % cols, Math.floor(i / cols)];
      let sum = 0;
      let n = 0;
      for (let y = Math.max(0, r - 1); y <= Math.min(rows - 1, r + 1); y++) for (let x = Math.max(0, c - 1); x <= Math.min(cols - 1, c + 1); x++, n++) sum += Math.max(paper[y * cols + x], floor);
      return sum / n;
    });
    for (let y = 0; y < height; y++) {
      const gy = Math.min(Math.max((y + 0.5) / cell - 0.5, 0), rows - 1);
      const r0 = Math.floor(gy);
      const r1 = Math.min(r0 + 1, rows - 1);
      for (let x = 0; x < width; x++) {
        const gx = Math.min(Math.max((x + 0.5) / cell - 0.5, 0), cols - 1);
        const c0 = Math.floor(gx);
        const c1 = Math.min(c0 + 1, cols - 1);
        const top = smooth[r0 * cols + c0] * (1 - gx + c0) + smooth[r0 * cols + c1] * (gx - c0);
        const bottom = smooth[r1 * cols + c0] * (1 - gx + c0) + smooth[r1 * cols + c1] * (gx - c0);
        const i = (y * width + x) * 4 + k;
        data[i] = (data[i] * 250) / Math.max(top * (1 - gy + r0) + bottom * (gy - r0), 30);
      }
    }
  }
}

/** Ein PDF mit einem JPEG je Seite. Die Seiten passen auf A4, die Bilder bleiben unverändert. */
export function makePdf(pages: { jpeg: Uint8Array; width: number; height: number }[]): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const add = (part: string | Uint8Array) => {
    const bytes = typeof part === 'string' ? encoder.encode(part) : part;
    parts.push(bytes);
    length += bytes.length;
  };
  const object = (id: number, dict: string, stream?: Uint8Array) => {
    offsets[id] = length;
    add(`${id} 0 obj\n${dict}\n`);
    if (stream) {
      add('stream\n');
      add(stream);
      add('\nendstream\n');
    }
    add('endobj\n');
  };
  add('%PDF-1.4\n');
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`);
  pages.forEach(({ jpeg, width, height }, i) => {
    const id = 3 + i * 3;
    const [maxWidth, maxHeight] = width > height ? [842, 595] : [595, 842];
    const scale = Math.min(maxWidth / width, maxHeight / height);
    const [w, h] = [(width * scale).toFixed(2), (height * scale).toFixed(2)];
    const content = encoder.encode(`q ${w} 0 0 ${h} 0 0 cm /Im Do Q`);
    object(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Contents ${id + 1} 0 R /Resources << /XObject << /Im ${id + 2} 0 R >> >> >>`);
    object(id + 1, `<< /Length ${content.length} >>`, content);
    object(id + 2, `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>`, jpeg);
  });
  const start = length;
  add(`xref\n0 ${offsets.length}\n0000000000 65535 f \n${offsets.slice(1).map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`);
  add(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`);
  const result = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    result.set(part, at);
    at += part.length;
  }
  return result;
}
