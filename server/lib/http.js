export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export const bad = (message) => new HttpError(400, message);
export const notFound = () => new HttpError(404, 'Nicht gefunden.');

/** Reicht Fehler aus async-Handlern an die Fehlerbehandlung weiter. */
export const wrap = (fn) => (req, res, next) => Promise.resolve().then(() => fn(req, res, next)).catch(next);

export function text(value, label, { max = 2000, required = false } = {}) {
  const result = String(value ?? '').trim();
  if (required && !result) throw bad(`${label} fehlt.`);
  if (result.length > max) throw bad(`${label} ist zu lang.`);
  return result;
}

export function isoDate(value, label) {
  const s = String(value ?? '');
  const d = new Date(`${s}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) {
    throw bad(`${label} ist kein gültiges Datum.`);
  }
  return s;
}

export function integer(value, label, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw bad(`${label} ist ungültig.`);
  return value;
}
