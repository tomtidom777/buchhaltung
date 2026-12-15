import multer from 'multer';

export const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024, files: 10 } });

/** multer liefert Dateinamen als latin1, Browser senden UTF-8. */
export const fileName = (file) => Buffer.from(file.originalname, 'latin1').toString('utf8').replace(/[\x00-\x1f/\\]/g, '_').slice(0, 200);

/** Erkennt den Dateityp am Inhalt, nicht am Namen. */
export function detectType(buffer) {
  const ascii = (from, to) => buffer.toString('latin1', from, to);
  if (buffer.subarray(0, 1024).includes('%PDF-')) return ['application/pdf', 'pdf'];
  if (ascii(0, 3) === '\xff\xd8\xff') return ['image/jpeg', 'jpg'];
  if (ascii(0, 8) === '\x89PNG\r\n\x1a\n') return ['image/png', 'png'];
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return ['image/webp', 'webp'];
  if (ascii(4, 8) === 'ftyp' && /^(heic|heix|mif1|msf1)$/.test(ascii(8, 12))) return ['image/heic', 'heic'];
  return null;
}
