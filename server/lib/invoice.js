// Reine Rechenlogik rund um Rechnungen (ohne Datenbank, damit sie testbar bleibt).
export function totals(items, vatMode, vatRate) {
  const net = items.reduce((sum, i) => sum + lineTotal(i), 0);
  const vat = vatMode === 'vat' ? roundHalfAway((net * vatRate) / 100) : 0;
  return { net, vat, gross: net + vat };
}

const roundHalfAway = (n) => Math.sign(n) * Math.round(Math.abs(n) + 1e-7);
export const lineTotal = (item) => roundHalfAway(item.quantity * item.unit_price) || 0;

/** {JAHR} = Jahr der Rechnung, {NR} = laufende Nummer, {NR3} = dreistellig mit Nullen. */
export const formatNumber = (format, number, date) =>
  format
    .replaceAll('{JAHR}', date.slice(0, 4))
    .replace(/\{NR(\d?)\}/g, (_, digits) => String(number).padStart(Number(digits) || 0, '0'));

/** Umkehrung von formatNumber: liest die laufende Nummer aus, oder null bei anderem Format. */
export function numberFrom(format, value) {
  const pattern = format.split(/(\{JAHR\}|\{NR\d?\})/).map((part) =>
    part === '{JAHR}' ? '\\d{4}' : /^\{NR/.test(part) ? '(\\d{1,8})' : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('');
  const match = value.match(new RegExp(`^${pattern}$`));
  return match ? Number(match[1]) : null;
}

const euro = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
export const formatEuro = (cents) => euro.format((cents || 0) / 100).replace(/ /g, ' ');
export const formatDate = (iso) => iso.split('-').reverse().join('.');
