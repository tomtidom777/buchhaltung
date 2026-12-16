// Buchungen und ihre Anhänge. Löschen blendet nur aus, damit es rückgängig gemacht werden kann.
import { Router } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { db, transaction } from '../db.js';
import { env } from '../env.js';
import { bad, integer, isoDate, notFound, text, wrap } from '../lib/http.js';
import { checkCredit, creditCustomer } from './credits.js';
import { detectType, fileName, upload } from '../lib/upload.js';

const router = Router();

function parseEntry(b = {}) {
  if (b.type !== 'in' && b.type !== 'out') throw bad('Bitte Einnahme oder Ausgabe wählen.');
  let invoiceId = b.invoice_id || null;
  if (invoiceId) {
    const invoice = db.prepare('SELECT kind, status FROM invoices WHERE id = ?').get(String(invoiceId));
    if (!invoice || invoice.status === 'draft' || invoice.kind !== 'invoice') throw bad('Diese Rechnung kann nicht verknüpft werden.');
    if (b.type !== 'in') throw bad('Eigene Rechnungen lassen sich nur mit Einnahmen verknüpfen.');
    invoiceId = String(invoiceId);
  }
  if (b.credit_customer_id && b.type !== 'in') throw bad('Guthaben entsteht nur durch Einnahmen.');
  const amount = integer(b.amount, 'Betrag', 1, 1e11);
  const creditId = b.credit_customer_id ? creditCustomer(b.credit_customer_id) : null;
  const creditAmount = creditId ? integer(b.credit_amount ?? amount, 'Guthaben', 1, 1e11) : null;
  if (creditAmount > amount) throw bad('Das Guthaben kann nicht größer sein als der Betrag.');
  return [
    b.type,
    isoDate(b.date, 'Datum'),
    amount,
    text(b.description, 'Beschreibung', { required: true, max: 300 }),
    text(b.note, 'Notiz'),
    invoiceId,
    creditId,
    creditAmount,
  ];
}

/** Ändert eine Buchung und prüft die Guthaben davor und danach. Passt etwas nicht, bleibt alles beim Alten. */
const change = (id, sql, ...values) => transaction(() => {
  const creditOf = () => db.prepare('SELECT credit_customer_id AS id FROM entries WHERE id = ?').get(id)?.id;
  const before = creditOf();
  const { changes } = db.prepare(sql).run(...values, id);
  if (!changes) throw notFound();
  for (const customer of new Set([before, creditOf()])) checkCredit(customer);
});

router.get('/entries', (_req, res) => {
  const attachments = Map.groupBy(
    db.prepare('SELECT id, entry_id, name, mime, size FROM attachments WHERE deleted_at IS NULL ORDER BY created_at').all(),
    (a) => a.entry_id,
  );
  const rows = db.prepare(`
    SELECT e.id, e.type, e.date, e.amount, e.description, e.note, e.invoice_id, i.number AS invoice_number,
      e.credit_customer_id, e.credit_amount, c.name AS credit_customer_name
    FROM entries e LEFT JOIN invoices i ON i.id = e.invoice_id LEFT JOIN customers c ON c.id = e.credit_customer_id
    WHERE e.deleted_at IS NULL ORDER BY e.date DESC, e.created_at DESC`).all();
  res.json(rows.map((e) => ({ ...e, attachments: attachments.get(e.id) ?? [] })));
});

router.post('/entries', wrap((req, res) => {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(`INSERT INTO entries (type, date, amount, description, note, invoice_id, credit_customer_id, credit_amount, id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(...parseEntry(req.body), id, now, now);
  res.status(201).json({ id });
}));

router.put('/entries/:id', wrap((req, res) => {
  change(req.params.id, `UPDATE entries SET type = ?, date = ?, amount = ?, description = ?, note = ?, invoice_id = ?, credit_customer_id = ?, credit_amount = ?, updated_at = ?
    WHERE id = ? AND deleted_at IS NULL`, ...parseEntry(req.body), new Date().toISOString());
  res.json({ ok: true });
}));

router.delete('/entries/:id', wrap((req, res) => {
  change(req.params.id, 'UPDATE entries SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL', new Date().toISOString());
  res.json({ ok: true });
}));

router.post('/entries/:id/restore', wrap((req, res) => {
  change(req.params.id, 'UPDATE entries SET deleted_at = NULL WHERE id = ?');
  res.json({ ok: true });
}));

router.post('/entries/:id/attachments', upload.array('files'), wrap((req, res) => {
  if (!db.prepare('SELECT 1 FROM entries WHERE id = ? AND deleted_at IS NULL').get(req.params.id)) throw notFound();
  if (!req.files?.length) throw bad('Keine Datei ausgewählt.');
  const files = req.files.map((f) => {
    const name = fileName(f);
    const type = detectType(f.buffer);
    if (!type) throw bad(`„${name}“ ist kein PDF und kein Bild.`);
    const id = crypto.randomUUID();
    return { id, name, mime: type[0], size: f.size, file: `beleg-${id}.${type[1]}`, buffer: f.buffer };
  });
  const written = [];
  try {
    for (const f of files) {
      const target = path.join(env.filesDir, f.file);
      written.push(target);
      fs.writeFileSync(target, f.buffer);
    }
    transaction(() => {
      const insert = db.prepare('INSERT INTO attachments (id, entry_id, name, mime, size, file, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
      for (const f of files) insert.run(f.id, req.params.id, f.name, f.mime, f.size, f.file, new Date().toISOString());
    });
  } catch (err) {
    for (const target of written) fs.rmSync(target, { force: true });
    throw err;
  }
  res.status(201).json({ ok: true });
}));

router.get('/attachments/:id', wrap((req, res) => {
  const a = db.prepare('SELECT * FROM attachments WHERE id = ? AND deleted_at IS NULL').get(req.params.id);
  if (!a) throw notFound();
  res.removeHeader('Content-Security-Policy'); // stört sonst die PDF-Anzeige mancher Browser
  res.set('Content-Type', a.mime);
  res.set('Content-Disposition', `${a.mime === 'image/heic' ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(a.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`);
  res.sendFile(path.join(env.filesDir, a.file), { cacheControl: false });
}));

router.delete('/attachments/:id', wrap((req, res) => {
  const { changes } = db.prepare('UPDATE attachments SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL')
    .run(new Date().toISOString(), req.params.id);
  if (!changes) throw notFound();
  res.json({ ok: true });
}));

export default router;
