// Belege auslesen und schon geschriebene Rechnungen übernehmen.
import { Router } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { db, getSettings, transaction } from '../db.js';
import { env } from '../env.js';
import { bad, HttpError, integer, isoDate, text, wrap } from '../lib/http.js';
import { numberFrom } from '../../shared/calc.js';
import { readText } from '../lib/ocr.js';
import { parseInvoice, suggestEntry } from '../lib/scan.js';
import { detectType, upload } from '../lib/upload.js';

const router = Router();

/** Liest nur und speichert nichts. Das Ergebnis füllt das Formular vor. */
router.post('/scan', upload.single('file'), wrap(async (req, res) => {
  const type = req.file && detectType(req.file.buffer);
  if (!type) throw bad('Das ist kein PDF und kein Bild.');
  let passes;
  try {
    passes = await readText(req.file.buffer, type[0]);
  } catch (err) {
    console.warn('[buchhaltung] Beleg nicht lesbar:', err.message);
    throw new HttpError(422, 'Der Beleg konnte nicht gelesen werden.');
  }
  if (req.query.as === 'invoice') return res.json(parseInvoice(passes));
  const invoices = db.prepare("SELECT id, number FROM invoices WHERE kind = 'invoice' AND status = 'final'").all();
  res.json(suggestEntry(passes, getSettings(), invoices));
}));

const SENDER_FIELDS = ['company_name', 'address', 'email', 'phone', 'website', 'tax_number', 'bank_name', 'iban', 'bic'];

router.post('/invoices/import', upload.single('file'), wrap((req, res) => {
  if (!req.file || detectType(req.file.buffer)?.[1] !== 'pdf') throw bad('Bitte die Rechnung als PDF hochladen.');
  let b;
  try {
    b = JSON.parse(req.body.data) ?? {};
  } catch {
    throw bad('Ungültige Angaben.');
  }
  const number = text(b.number, 'Rechnungsnummer', { required: true, max: 60 });
  const name = text(b.customer_name, 'Kundenname', { required: true, max: 200 });
  const contact = text(b.customer_contact, 'Ansprechpartner', { max: 200 });
  const address = text(b.customer_address, 'Kundenadresse', { max: 500 });
  const email = text(b.customer_email, 'E-Mail des Kunden', { max: 200 });
  const date = isoDate(b.date, 'Rechnungsdatum');
  const due = isoDate(b.due_date, 'Fälligkeitsdatum');
  if (due < date) throw bad('Das Fälligkeitsdatum liegt vor dem Rechnungsdatum.');
  const service = text(b.service_date, 'Leistungsdatum', { max: 60 });
  const description = text(b.description, 'Leistung', { required: true, max: 1000 });
  const gross = integer(b.gross, 'Betrag', 1, 1e11);
  const paidDate = b.paid_date ? isoDate(b.paid_date, 'Zahlungsdatum') : null;
  if (db.prepare('SELECT 1 FROM invoices WHERE number = ?').get(number)) throw new HttpError(409, `Die Rechnung ${number} ist schon vorhanden.`);

  const settings = getSettings();
  const mode = b.klein ? 'klein' : settings.vat_mode === 'vat' ? 'vat' : 'none';
  const net = mode === 'vat' ? Math.round(gross / (1 + settings.vat_rate / 100)) : gross;
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const file = `rechnung-${crypto.randomUUID()}.pdf`;
  const target = path.join(env.filesDir, file);
  try {
    fs.writeFileSync(target, req.file.buffer);
    transaction(() => {
      let customer = db.prepare('SELECT id FROM customers WHERE name = ? COLLATE NOCASE AND deleted_at IS NULL').get(name)?.id;
      if (!customer) {
        customer = crypto.randomUUID();
        db.prepare('INSERT INTO customers (id, name, contact, address, email, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(customer, name, contact, address, email, now);
      }
      db.prepare(`INSERT INTO invoices (id, status, number, customer_id, customer_name, customer_contact, customer_address, customer_email, date, service_date, due_date, items,
        vat_mode, vat_rate, net, vat, gross, pdf_file, imported, created_at, finalized_at) VALUES (?, 'final', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`)
        .run(id, number, customer, name, contact, address, email, date, service, due, JSON.stringify([{ description, quantity: 1, unit: '', unit_price: net }]),
          mode, settings.vat_rate, net, gross - net, gross, file, now, now);
      if (paidDate) {
        db.prepare(`INSERT INTO entries (id, type, date, amount, description, invoice_id, created_at, updated_at) VALUES (?, 'in', ?, ?, ?, ?, ?, ?)`)
          .run(crypto.randomUUID(), paidDate, gross, `Rechnung ${number}, ${name}`.slice(0, 300), id, now, now);
      }
      // Neue Rechnungen zählen hinter der höchsten hochgeladenen Nummer weiter.
      const used = numberFrom(settings.number_format, number);
      if (used && used >= settings.next_number) db.prepare('UPDATE settings SET next_number = ? WHERE id = 1').run(used + 1);
      // Absenderdaten nur übernehmen, solange dort noch nichts eingetragen ist.
      if (b.sender && !settings.company_name) {
        for (const key of SENDER_FIELDS) {
          const value = text(b.sender[key], 'Absender');
          if (value && !settings[key]) db.prepare(`UPDATE settings SET ${key} = ? WHERE id = 1`).run(value);
        }
        if (mode === 'klein' && !settings.vat_mode) db.prepare("UPDATE settings SET vat_mode = 'klein' WHERE id = 1").run();
      }
    });
  } catch (err) {
    fs.rmSync(target, { force: true });
    throw err;
  }
  res.status(201).json({ id });
}));

export default router;
