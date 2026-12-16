-- Alle Beträge sind ganze Cent, alle Daten ISO (JJJJ-MM-TT).
CREATE TABLE IF NOT EXISTS settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  company_name TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  website TEXT NOT NULL DEFAULT '',
  tax_number TEXT NOT NULL DEFAULT '',
  bank_name TEXT NOT NULL DEFAULT '',
  iban TEXT NOT NULL DEFAULT '',
  bic TEXT NOT NULL DEFAULT '',
  -- '' = noch nicht gewählt, 'klein' = §19 UStG, 'vat' = mit Umsatzsteuer, 'none' = ohne Hinweis
  vat_mode TEXT NOT NULL DEFAULT '' CHECK (vat_mode IN ('', 'klein', 'vat', 'none')),
  vat_rate REAL NOT NULL DEFAULT 19,
  number_format TEXT NOT NULL DEFAULT 'RE-{JAHR}-{NR4}',
  next_number INTEGER NOT NULL DEFAULT 1,
  payment_days INTEGER NOT NULL DEFAULT 14,
  intro_text TEXT NOT NULL DEFAULT '',
  outro_text TEXT NOT NULL DEFAULT '',
  opening_balance INTEGER NOT NULL DEFAULT 0
);
INSERT INTO settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS customers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  contact TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE TABLE IF NOT EXISTS invoices (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL DEFAULT 'invoice' CHECK (kind IN ('invoice', 'storno')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'final', 'cancelled')),
  number TEXT UNIQUE,
  customer_id TEXT REFERENCES customers(id),
  customer_name TEXT NOT NULL,
  customer_contact TEXT NOT NULL DEFAULT '',
  customer_address TEXT NOT NULL DEFAULT '',
  customer_email TEXT NOT NULL DEFAULT '',
  date TEXT NOT NULL,
  service_date TEXT NOT NULL DEFAULT '',
  due_date TEXT NOT NULL,
  items TEXT NOT NULL,
  intro_text TEXT NOT NULL DEFAULT '',
  outro_text TEXT NOT NULL DEFAULT '',
  -- Erst beim Abschließen gefüllt und danach unveränderlich:
  vat_mode TEXT,
  vat_rate REAL,
  net INTEGER,
  vat INTEGER,
  gross INTEGER,
  pdf_file TEXT,
  cancels_id TEXT REFERENCES invoices(id),
  -- 1 = von außen hochgeladen, das PDF ist das Original
  imported INTEGER NOT NULL DEFAULT 0,
  -- Stornierte Rechnungen lassen sich aus der Ansicht löschen, Nummer und PDF bleiben aufbewahrt
  hidden_at TEXT,
  -- Von Hand als bezahlt markiert, ohne dass es eine Buchung gibt
  paid_at TEXT,
  created_at TEXT NOT NULL,
  finalized_at TEXT
);

CREATE TABLE IF NOT EXISTS entries (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('in', 'out')),
  date TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  description TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  invoice_id TEXT REFERENCES invoices(id),
  -- Vorauszahlung: zählt zum Guthaben dieses Kunden
  credit_customer_id TEXT REFERENCES customers(id),
  -- Welcher Teil von amount Guthaben ist, der Rest ist schon geleistet
  credit_amount INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_entries_date ON entries(date);
CREATE INDEX IF NOT EXISTS idx_entries_invoice ON entries(invoice_id);

-- Erledigte Arbeit, die vom Guthaben eines Kunden abgezogen wird. Hier fließt kein Geld.
CREATE TABLE IF NOT EXISTS credit_uses (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers(id),
  date TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  description TEXT NOT NULL,
  created_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_credit_uses_customer ON credit_uses(customer_id);

CREATE TABLE IF NOT EXISTS attachments (
  id TEXT PRIMARY KEY,
  entry_id TEXT NOT NULL REFERENCES entries(id),
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  file TEXT NOT NULL,
  created_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_attachments_entry ON attachments(entry_id);
