// Guthaben: Kunden zahlen im Voraus (Einnahme mit credit_customer_id, davon credit_amount), erledigte Arbeit wird in Teilen abgezogen.
// Ein Abzug bewegt kein Geld. Er ändert weder Kontostand noch Einnahmen.
import { Router } from 'express';
import crypto from 'node:crypto';
import { db, transaction } from '../db.js';
import { bad, HttpError, integer, isoDate, notFound, text, wrap } from '../lib/http.js';
import { formatEuro } from '../../shared/calc.js';

const router = Router();

/** Innerhalb der Transaktion nach jeder Änderung aufrufen: Ein Guthaben darf nie unter null fallen. */
export function checkCredit(customerId) {
  if (!customerId) return;
  const { deleted_at, paid, used } = db.prepare(`
    SELECT deleted_at,
      (SELECT COALESCE(SUM(credit_amount), 0) FROM entries WHERE credit_customer_id = c.id AND type = 'in' AND deleted_at IS NULL) AS paid,
      (SELECT COALESCE(SUM(amount), 0) FROM credit_uses WHERE customer_id = c.id AND deleted_at IS NULL) AS used
    FROM customers c WHERE id = ?`).get(customerId);
  if (deleted_at) throw new HttpError(409, 'Der Kunde zu diesem Guthaben wurde gelöscht.');
  if (used > paid) throw new HttpError(409, `So viel Guthaben ist nicht da: eingezahlt ${formatEuro(paid)}, abgezogen wären ${formatEuro(used)}.`);
}

/** Prüft die Auswahl aus einem Formular. */
export function creditCustomer(value) {
  const id = String(value ?? '');
  if (!db.prepare('SELECT 1 FROM customers WHERE id = ? AND deleted_at IS NULL').get(id)) throw bad('Bitte wählen, wem das Guthaben gehört.');
  return id;
}

const parseUse = (b = {}) => [
  isoDate(b.date, 'Datum'),
  integer(b.amount, 'Betrag', 1, 1e11),
  text(b.description, 'Wofür', { required: true, max: 300 }),
];

/** Führt eine Änderung aus und macht sie rückgängig, wenn das Guthaben danach nicht stimmt. */
const change = (id, sql, ...values) => transaction(() => {
  const { changes } = db.prepare(sql).run(...values, id);
  if (!changes) throw notFound();
  checkCredit(db.prepare('SELECT customer_id FROM credit_uses WHERE id = ?').get(id).customer_id);
});

router.get('/credit-uses', (_req, res) => {
  res.json(db.prepare('SELECT id, customer_id, date, amount, description FROM credit_uses WHERE deleted_at IS NULL ORDER BY date, created_at').all());
});

router.post('/credit-uses', wrap((req, res) => {
  const customerId = creditCustomer(req.body?.customer_id);
  const values = parseUse(req.body);
  const id = crypto.randomUUID();
  transaction(() => {
    db.prepare('INSERT INTO credit_uses (date, amount, description, customer_id, id, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(...values, customerId, id, new Date().toISOString());
    checkCredit(customerId);
  });
  res.status(201).json({ id });
}));

router.put('/credit-uses/:id', wrap((req, res) => {
  change(req.params.id, 'UPDATE credit_uses SET date = ?, amount = ?, description = ? WHERE id = ? AND deleted_at IS NULL', ...parseUse(req.body));
  res.json({ ok: true });
}));

router.delete('/credit-uses/:id', wrap((req, res) => {
  change(req.params.id, 'UPDATE credit_uses SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL', new Date().toISOString());
  res.json({ ok: true });
}));

router.post('/credit-uses/:id/restore', wrap((req, res) => {
  change(req.params.id, 'UPDATE credit_uses SET deleted_at = NULL WHERE id = ?');
  res.json({ ok: true });
}));

export default router;
