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
