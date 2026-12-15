// Einstellungen und Kunden
import { Router } from 'express';
import crypto from 'node:crypto';
import { db, getSettings } from '../db.js';
import { bad, HttpError, integer, notFound, text, wrap } from '../lib/http.js';

const router = Router();

router.get('/settings', (_req, res) => res.json(getSettings()));

router.put('/settings', wrap((req, res) => {
  const b = req.body ?? {};
  const s = {};
  for (const [key, label] of Object.entries({
    company_name: 'Name', address: 'Adresse', email: 'E-Mail', phone: 'Telefon', website: 'Webseite',
    tax_number: 'Steuernummer', bank_name: 'Bank', iban: 'IBAN', bic: 'BIC',
    intro_text: 'Einleitung', outro_text: 'Schlusstext',
  })) s[key] = text(b[key], label);
  if (!['', 'klein', 'vat', 'none'].includes(b.vat_mode)) throw bad('Umsatzsteuer-Auswahl ist ungültig.');
  s.vat_mode = b.vat_mode;
  if (typeof b.vat_rate !== 'number' || !(b.vat_rate >= 0 && b.vat_rate <= 100)) throw bad('Steuersatz ist ungültig.');
  s.vat_rate = b.vat_rate;
  s.number_format = text(b.number_format, 'Nummernformat', { required: true, max: 40 });
  if (!/\{NR\d?\}/.test(s.number_format)) throw bad('Das Nummernformat muss {NR} enthalten.');
  s.next_number = integer(b.next_number, 'Nächste Nummer', 1, 99999999);
  s.payment_days = integer(b.payment_days, 'Zahlungsziel', 0, 365);
  s.opening_balance = integer(b.opening_balance, 'Anfangsbestand', -1e11, 1e11);
  const keys = Object.keys(s);
  db.prepare(`UPDATE settings SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = 1`).run(...keys.map((k) => s[k]));
  res.json(getSettings());
}));

const customer = (b) => [
  text(b?.name, 'Name', { required: true, max: 200 }),
  text(b?.contact, 'Ansprechpartner', { max: 200 }),
  text(b?.address, 'Adresse', { max: 500 }),
  text(b?.email, 'E-Mail', { max: 200 }),
  text(b?.phone, 'Telefon', { max: 60 }),
];

router.get('/customers', (_req, res) => {
  res.json(db.prepare('SELECT id, name, contact, address, email, phone FROM customers WHERE deleted_at IS NULL ORDER BY name COLLATE NOCASE').all());
});
router.post('/customers', wrap((req, res) => {
  const id = crypto.randomUUID();
  db.prepare('INSERT INTO customers (id, name, contact, address, email, phone, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, ...customer(req.body), new Date().toISOString());
  res.status(201).json({ id });
}));
router.put('/customers/:id', wrap((req, res) => {
  const { changes } = db.prepare('UPDATE customers SET name = ?, contact = ?, address = ?, email = ?, phone = ? WHERE id = ? AND deleted_at IS NULL')
    .run(...customer(req.body), req.params.id);
  if (!changes) throw notFound();
  res.json({ ok: true });
}));
router.delete('/customers/:id', wrap((req, res) => {
  const { id } = req.params;
  if (db.prepare(`SELECT 1 FROM entries WHERE credit_customer_id = ? AND deleted_at IS NULL
    UNION ALL SELECT 1 FROM credit_uses WHERE customer_id = ? AND deleted_at IS NULL`).get(id, id)) {
    throw new HttpError(409, 'Zu diesem Kunden gibt es Guthaben-Buchungen. Er kann deshalb nicht gelöscht werden.');
  }
  const { changes } = db.prepare('UPDATE customers SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL')
    .run(new Date().toISOString(), id);
  if (!changes) throw notFound();
  res.json({ ok: true });
}));

export default router;
