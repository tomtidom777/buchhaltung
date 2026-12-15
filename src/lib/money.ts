/** Liest deutsche Zahlen: „1.234,56“, „1234,5“, „12.50“. Punkt vor genau drei Ziffern gilt als Tausenderpunkt. */
export function parseNumber(input: string, decimals = 2): number | null {
  let s = input.replace(/[\s€]/g, '');
  if (s.includes(',')) {
    if (!/^-?(\d+|\d{1,3}(\.\d{3})+),\d+$/.test(s)) return null;
    s = s.replace(/\./g, '').replace(',', '.');
  } else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) {
    s = s.replace(/\./g, '');
  }
  if (!/^-?\d+(\.\d+)?$/.test(s) || (s.split('.')[1]?.length ?? 0) > decimals) return null;
  return Number(s);
}

export function parseCents(input: string): number | null {
  const n = parseNumber(input);
  return n === null ? null : Math.round(n * 100);
}

const euro = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
export const formatEuro = (cents: number) => euro.format(cents / 100);
export const centsToInput = (cents: number) => (cents / 100).toFixed(2).replace('.', ',');
export const numberToInput = (n: number) => String(n).replace('.', ',');

/** Umkehrung von formatDate. null, wenn der Text kein einzelnes Datum ist, zum Beispiel ein Zeitraum. */
export const dateToIso = (text: string) => text.trim().match(/^(\d{2})\.(\d{2})\.(\d{4})$/)?.slice(1).reverse().join('-') ?? null;

export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);

export const formatDate = (iso: string) => iso.split('-').reverse().join('.');

export function isoToday(addDays = 0, from?: string): string {
  const d = from ? new Date(`${from}T12:00:00`) : new Date();
  d.setDate(d.getDate() + addDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
