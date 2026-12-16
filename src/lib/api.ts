export interface Attachment { id: string; name: string; mime: string; size: number }
export interface Entry {
  id: string; type: 'in' | 'out'; date: string; amount: number; description: string; note: string;
  invoice_id: string | null; invoice_number: string | null;
  /** Gesetzt, wenn die Einnahme zum Guthaben dieses Kunden zählt */
  credit_customer_id: string | null; credit_customer_name: string | null;
  /** Welcher Teil des Betrags Guthaben ist */
  credit_amount: number | null; attachments: Attachment[];
}
/** Erledigte Arbeit, vom Guthaben abgezogen */
export interface CreditUse { id: string; customer_id: string; date: string; amount: number; description: string }
export interface Customer { id: string; name: string; contact: string; address: string; email: string; phone: string }
export interface Item { description: string; quantity: number; unit: string; unit_price: number }
export interface Invoice {
  id: string; kind: 'invoice' | 'storno'; status: 'draft' | 'final' | 'cancelled'; number: string | null;
  customer_id: string | null; customer_name: string; customer_contact: string; customer_address: string; customer_email: string;
  date: string; service_date: string; due_date: string; items: Item[]; intro_text: string; outro_text: string;
  net: number; vat: number; gross: number; paid: number; imported: number;
  /** Gesetzt, wenn die stornierte Rechnung aus der Ansicht gelöscht wurde */
  hidden_at: string | null;
  /** Gesetzt, wenn die Rechnung von Hand als bezahlt markiert wurde */
  paid_at: string | null;
}
export interface Settings {
  company_name: string; address: string; email: string; phone: string; website: string; tax_number: string;
  bank_name: string; iban: string; bic: string; vat_mode: '' | 'klein' | 'vat' | 'none'; vat_rate: number;
  number_format: string; next_number: number; payment_days: number; intro_text: string; outro_text: string; opening_balance: number;
}
export interface Data { entries: Entry[]; invoices: Invoice[]; customers: Customer[]; creditUses: CreditUse[]; settings: Settings }

/** Aus einem Beleg gelesene Vorschläge */
export interface ScannedEntry { type: 'in' | 'out'; date: string | null; amount: number | null; description: string; invoice_id: string | null; own_invoice: boolean }
export type Sender = Pick<Settings, 'company_name' | 'address' | 'email' | 'phone' | 'website' | 'tax_number' | 'bank_name' | 'iban' | 'bic'>;
export interface ScannedInvoice {
  number: string; date: string | null; service_date: string; payment_days: number | null; gross: number | null; klein: boolean;
  customer_name: string; customer_contact: string; customer_address: string; customer_email: string; description: string; sender: Sender | null;
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function api<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  const isForm = body instanceof FormData;
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: body && !isForm ? { 'Content-Type': 'application/json' } : undefined,
      body: isForm ? body : body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'Keine Verbindung zum Server.');
  }
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, json?.error ?? `Fehler ${res.status}`);
  return json as T;
}

export async function loadAll(): Promise<Data> {
  const [entries, invoices, customers, creditUses, settings] = await Promise.all([
    api<Entry[]>('GET', '/entries'),
    api<Invoice[]>('GET', '/invoices'),
    api<Customer[]>('GET', '/customers'),
    api<CreditUse[]>('GET', '/credit-uses'),
    api<Settings>('GET', '/settings'),
  ]);
  return { entries, invoices, customers, creditUses, settings };
}

export function scanFile<T>(file: File, as: 'entry' | 'invoice'): Promise<T> {
  const form = new FormData();
  form.append('file', file);
  return api<T>('POST', `/scan?as=${as}`, form);
}

export const errorText = (err: unknown) => (err instanceof Error ? err.message : 'Unbekannter Fehler.');
export const pdfUrl = (id: string, download = false) => `/api/invoices/${id}/pdf${download ? '?download=1' : ''}`;
