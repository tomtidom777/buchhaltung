// Rechnen und Formatieren. Server und Oberfläche benutzen dieselben Funktionen,
// damit Anzeige, PDF und gespeicherte Beträge immer übereinstimmen.
/** @typedef {{ quantity: number, unit_price: number }} Line */

/** Kaufmännisch runden, auch bei negativen Beträgen (Storno). @param {number} n */
const roundHalfAway = (n) => Math.sign(n) * Math.round(Math.abs(n) + 1e-7) || 0;

/** @param {Line} item */
export const lineTotal = (item) => roundHalfAway(item.quantity * item.unit_price);

/** @param {Line[]} items @param {string | null} vatMode @param {number} vatRate */
export function totals(items, vatMode, vatRate) {
  const net = items.reduce((sum, i) => sum + lineTotal(i), 0);
  const vat = vatMode === 'vat' ? roundHalfAway((net * vatRate) / 100) : 0;
  return { net, vat, gross: net + vat };
}

/** Summe der Buchungen einer Art in Cent. @param {{ type: string, amount: number }[]} entries @param {'in' | 'out'} type */
export const sumOf = (entries, type) => entries.reduce((sum, e) => (e.type === type ? sum + e.amount : sum), 0);

/**
 * Offenes Guthaben in Cent: Vorauszahlungen minus Abzüge. Ohne Kunde die Summe aller Kunden.
 * @param {{ credit_amount: number | null, credit_customer_id: string | null }[]} entries
 * @param {{ amount: number, customer_id: string }[]} uses
 * @param {string} [customerId]
 */
export const creditBalance = (entries, uses, customerId) =>
  entries.reduce((sum, e) => (e.credit_customer_id && (!customerId || e.credit_customer_id === customerId) ? sum + (e.credit_amount ?? 0) : sum), 0)
  - uses.reduce((sum, u) => (!customerId || u.customer_id === customerId ? sum + u.amount : sum), 0);

/**
 * {JAHR} = Jahr der Rechnung, {NR} = laufende Nummer, {NR3} = dreistellig mit Nullen.
 * @param {string} format @param {number | string} number @param {string} date
 */
export const formatNumber = (format, number, date) =>
  format
    .replaceAll('{JAHR}', date.slice(0, 4))
    .replace(/\{NR(\d?)\}/g, (_, digits) => String(number).padStart(Number(digits) || 0, '0'));

/** Umkehrung von formatNumber: liest die laufende Nummer aus, oder null bei anderem Format. @param {string} format @param {string} value */
export function numberFrom(format, value) {
  const pattern = format.split(/(\{JAHR\}|\{NR\d?\})/).map((part) =>
    part === '{JAHR}' ? '\\d{4}' : /^\{NR/.test(part) ? '(\\d{1,8})' : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('');
  const match = value.match(new RegExp(`^${pattern}$`));
  return match ? Number(match[1]) : null;
}

const euro = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
/** @param {number} cents */
export const formatEuro = (cents) => euro.format((cents || 0) / 100);

/** @param {string} iso */
export const formatDate = (iso) => iso.split('-').reverse().join('.');

/** Tage zwischen zwei ISO-Daten. @param {string} from @param {string} to */
export const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);
