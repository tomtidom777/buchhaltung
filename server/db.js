// Nutzt das in Node eingebaute SQLite, wie die Webseite.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { env, projectRoot } from './env.js';

export const db = new DatabaseSync(env.dbPath);
db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');
db.exec(fs.readFileSync(path.join(projectRoot, 'server', 'db', 'schema.sql'), 'utf8'));

// Umstellungen für Datenbanken aus älteren Versionen, jede läuft genau einmal.
const version = db.prepare('PRAGMA user_version').get().user_version;
if (version < 1) {
  const columns = db.prepare('PRAGMA table_info(invoices)').all().map((c) => c.name);
  if (!columns.includes('customer_email')) db.exec("ALTER TABLE invoices ADD COLUMN customer_email TEXT NOT NULL DEFAULT ''");
  if (!columns.includes('imported')) db.exec('ALTER TABLE invoices ADD COLUMN imported INTEGER NOT NULL DEFAULT 0');
  if (!db.prepare('SELECT 1 FROM invoices WHERE number IS NOT NULL').get()) {
    db.exec("UPDATE settings SET number_format = 'RE-{JAHR}-{NR4}' WHERE number_format = 'RE-{JAHR}-{NR3}'");
  }
  db.exec("UPDATE settings SET intro_text = '' WHERE intro_text = 'Vielen Dank für deinen Auftrag. Ich stelle dir folgende Leistungen in Rechnung:'");
  db.exec('PRAGMA user_version = 1');
}
if (version < 2) {
  const add = (table, column) => {
    const columns = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
    if (!columns.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} TEXT NOT NULL DEFAULT ''`);
  };
  add('customers', 'contact');
  add('customers', 'phone');
  add('invoices', 'customer_contact');
  // Bisher stand der Ansprechpartner als erste Zeile in der Adresse.
  const move = (table, address, contact, where) => {
    for (const row of db.prepare(`SELECT id, ${address} AS address FROM ${table} WHERE ${address} LIKE 'Ansprechpartner:%' AND ${where}`).all()) {
      const [first, ...rest] = row.address.split('\n');
      db.prepare(`UPDATE ${table} SET ${contact} = ?, ${address} = ? WHERE id = ?`).run(first.replace(/^Ansprechpartner:\s*/, ''), rest.join('\n'), row.id);
    }
  };
  move('customers', 'address', 'contact', '1');
  move('invoices', 'customer_address', 'customer_contact', "(status = 'draft' OR imported = 1)");
  db.exec('PRAGMA user_version = 2');
}
if (version < 3) {
  const columns = db.prepare('PRAGMA table_info(entries)').all().map((c) => c.name);
  if (!columns.includes('credit_customer_id')) db.exec('ALTER TABLE entries ADD COLUMN credit_customer_id TEXT REFERENCES customers(id)');
  db.exec('PRAGMA user_version = 3');
}
if (version < 4) {
  const columns = db.prepare('PRAGMA table_info(invoices)').all().map((c) => c.name);
  if (!columns.includes('hidden_at')) db.exec('ALTER TABLE invoices ADD COLUMN hidden_at TEXT');
  db.exec('PRAGMA user_version = 4');
}
if (version < 5) {
  const columns = db.prepare('PRAGMA table_info(invoices)').all().map((c) => c.name);
  if (!columns.includes('paid_at')) db.exec('ALTER TABLE invoices ADD COLUMN paid_at TEXT');
  // Rechnungen und Buchungen sind getrennt: Was frühere Versionen aus Rechnungen gebucht haben, kommt heraus.
  // Die Einträge werden nur als gelöscht markiert, selbst eingetragene Buchungen bleiben.
  transaction(() => {
    const now = new Date().toISOString();
    const remove = db.prepare('UPDATE entries SET deleted_at = ? WHERE id = ?');
    // Beim Übernehmen einer Rechnung mitgebucht: beide haben denselben Zeitstempel.
    const imported = db.prepare(`SELECT e.id, e.invoice_id FROM entries e JOIN invoices i ON i.id = e.invoice_id
      WHERE e.deleted_at IS NULL AND e.credit_customer_id IS NULL AND i.imported = 1 AND e.created_at = i.created_at`).all();
    for (const entry of imported) {
      remove.run(now, entry.id);
      db.prepare('UPDATE invoices SET paid_at = ? WHERE id = ?').run(now, entry.invoice_id);
    }
    // Aus einer hochgeladenen Rechnungs-PDF ausgefüllt und nie geändert.
    const scanned = db.prepare(`SELECT e.id FROM entries e WHERE e.deleted_at IS NULL AND e.type = 'in' AND e.invoice_id IS NULL AND e.credit_customer_id IS NULL
      AND e.note = '' AND e.updated_at = e.created_at AND e.description LIKE 'Rechnung %, %'
      AND EXISTS (SELECT 1 FROM attachments a WHERE a.entry_id = e.id AND a.deleted_at IS NULL AND a.mime = 'application/pdf')`).all();
    for (const entry of scanned) remove.run(now, entry.id);
    db.exec('PRAGMA user_version = 5');
  });
}
if (version < 6) {
  const columns = db.prepare('PRAGMA table_info(entries)').all().map((c) => c.name);
  if (!columns.includes('credit_amount')) db.exec('ALTER TABLE entries ADD COLUMN credit_amount INTEGER');
  // Bisher war immer die ganze Einnahme Guthaben.
  db.exec('UPDATE entries SET credit_amount = amount WHERE credit_customer_id IS NOT NULL AND credit_amount IS NULL');
  db.exec('PRAGMA user_version = 6');
}

export function transaction(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export const getSettings = () => {
  const { id, ...settings } = db.prepare('SELECT * FROM settings WHERE id = 1').get();
  return settings;
};
