// Entwürfe sind frei änderbar. Abgeschlossene Rechnungen bleiben unverändert und werden nur storniert.
import { Router } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { db, getSettings, transaction } from '../db.js';
import { env } from '../env.js';
import { bad, HttpError, integer, isoDate, notFound, text, wrap } from '../lib/http.js';
import { formatDate, formatNumber, totals } from '../../shared/calc.js';
import { previewPdf } from '../lib/ocr.js';
import { renderInvoice } from '../lib/pdf.js';

const router = Router();

/** Entwürfe rechnen immer mit den aktuellen Einstellungen, fertige mit ihren gespeicherten Werten. */
function hydrate(row, settings) {
  const items = JSON.parse(row.items);
  if (row.status !== 'draft') return { ...row, items };
  const { vat_mode, vat_rate } = settings;
  return { ...row, items, vat_mode, vat_rate, ...totals(items, vat_mode, vat_rate) };
}

function find(id, settings = getSettings()) {
  const row = db.prepare('SELECT * FROM invoices WHERE id = ?').get(id);
  if (!row) throw notFound();
  return hydrate(row, settings);
}

function parseInvoice(b = {}) {
  if (!Array.isArray(b.items) || !b.items.length) throw bad('Bitte mindestens eine Position eintragen.');
  if (b.items.length > 200) throw bad('Zu viele Positionen.');
  const items = b.items.map((item, i) => {
    const quantity = item?.quantity;
    if (typeof quantity !== 'number' || !(quantity > 0 && quantity <= 1e6)) throw bad(`Menge in Position ${i + 1} ist ungültig.`);
    return {
      description: text(item.description, `Beschreibung in Position ${i + 1}`, { required: true, max: 1000 }),
      quantity: Math.round(quantity * 1000) / 1000,
      unit: text(item.unit, 'Einheit', { max: 20 }),
      unit_price: integer(item.unit_price, `Preis in Position ${i + 1}`, -1e9, 1e9),
    };
  });
  const date = isoDate(b.date, 'Rechnungsdatum');
  const due = isoDate(b.due_date, 'Fälligkeitsdatum');
  if (due < date) throw bad('Das Fälligkeitsdatum liegt vor dem Rechnungsdatum.');
  const customerId = b.customer_id ? String(b.customer_id) : null;
  if (customerId && !db.prepare('SELECT 1 FROM customers WHERE id = ?').get(customerId)) throw bad('Kunde nicht gefunden.');
  return [
    customerId,
    text(b.customer_name, 'Kundenname', { required: true, max: 200 }),
    text(b.customer_contact, 'Ansprechpartner', { max: 200 }),
    text(b.customer_address, 'Kundenadresse', { max: 500 }),
    text(b.customer_email, 'E-Mail des Kunden', { max: 200 }),
    date,
    text(b.service_date, 'Leistungsdatum', { max: 60 }),
    due,
    JSON.stringify(items),
    text(b.intro_text, 'Einleitung'),
    text(b.outro_text, 'Schlusstext'),
  ];
}

router.get('/invoices', (_req, res) => {
  const settings = getSettings();
  const rows = db.prepare(`
    SELECT i.*, COALESCE((SELECT SUM(amount) FROM entries e WHERE e.invoice_id = i.id AND e.deleted_at IS NULL), 0) AS paid
    FROM invoices i ORDER BY i.status = 'draft' DESC, i.date DESC, i.finalized_at DESC, i.created_at DESC`).all();
  res.json(rows.map((r) => {
    const { pdf_file, ...invoice } = hydrate(r, settings);
    return { ...invoice, paid: invoice.paid_at ? Math.max(invoice.paid, invoice.gross) : invoice.paid };
  }));
});

router.post('/invoices', wrap((req, res) => {
  const id = crypto.randomUUID();
  db.prepare(`INSERT INTO invoices (customer_id, customer_name, customer_contact, customer_address, customer_email, date, service_date, due_date, items, intro_text, outro_text, id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(...parseInvoice(req.body), id, new Date().toISOString());
  res.status(201).json({ id });
}));

router.put('/invoices/:id', wrap((req, res) => {
  const { changes } = db.prepare(`UPDATE invoices SET customer_id = ?, customer_name = ?, customer_contact = ?, customer_address = ?, customer_email = ?, date = ?, service_date = ?,
    due_date = ?, items = ?, intro_text = ?, outro_text = ? WHERE id = ? AND status = 'draft'`).run(...parseInvoice(req.body), req.params.id);
  if (!changes) throw new HttpError(409, 'Nur Entwürfe können geändert werden.');
  res.json({ ok: true });
}));

router.delete('/invoices/:id', wrap((req, res) => {
  const { changes } = db.prepare("DELETE FROM invoices WHERE id = ? AND status = 'draft'").run(req.params.id);
  if (!changes) throw new HttpError(409, 'Nur Entwürfe können gelöscht werden.');
  res.json({ ok: true });
}));

/**
 * Nimmt eine stornierte Rechnung zusammen mit ihrer Stornorechnung aus der Ansicht oder holt beide zurück.
 * Gelöscht wird nichts: Abgeschlossene Rechnungen müssen aufbewahrt werden, und ihre Nummern dürfen nicht fehlen.
 */
const setHidden = (hiddenAt) => wrap((req, res) => {
  const invoice = db.prepare('SELECT id, kind, status, cancels_id FROM invoices WHERE id = ?').get(req.params.id);
  if (!invoice) throw notFound();
  if (invoice.kind !== 'storno' && invoice.status !== 'cancelled') throw new HttpError(409, 'Nur stornierte Rechnungen können aus der Ansicht gelöscht werden.');
  const original = invoice.cancels_id ?? invoice.id;
  db.prepare('UPDATE invoices SET hidden_at = ? WHERE id = ? OR cancels_id = ?').run(hiddenAt(), original, original);
  res.json({ ok: true });
});
router.post('/invoices/:id/hide', setHidden(() => new Date().toISOString()));
router.post('/invoices/:id/show', setHidden(() => null));

/** Merkt nur an der Rechnung, ob sie bezahlt ist. Eine Buchung entsteht dabei nicht. */
const setPaid = (paidAt) => wrap((req, res) => {
  const { changes } = db.prepare("UPDATE invoices SET paid_at = ? WHERE id = ? AND kind = 'invoice' AND status = 'final'").run(paidAt(), req.params.id);
  if (!changes) throw new HttpError(409, 'Nur offene oder bezahlte Rechnungen können markiert werden.');
  res.json({ ok: true });
});
router.post('/invoices/:id/paid', setPaid(() => new Date().toISOString()));
router.post('/invoices/:id/unpaid', setPaid(() => null));

// Abschließen läuft strikt nacheinander, damit keine Nummer doppelt oder übersprungen wird.
let queue = Promise.resolve();
const exclusive = (fn) => {
  const result = queue.then(fn);
  queue = result.catch(() => {});
  return result;
};

/** Vergibt die nächste Nummer, legt das PDF ab und speichert beides in einer Transaktion. */
async function issue(invoice, settings, options, save) {
  const number = formatNumber(settings.number_format, settings.next_number, invoice.date);
  if (db.prepare('SELECT 1 FROM invoices WHERE number = ?').get(number)) {
    throw new HttpError(409, `Die Nummer ${number} ist schon vergeben. Bitte in den Einstellungen die nächste Nummer anpassen.`);
  }
  const pdf = await renderInvoice({ ...invoice, number }, settings, options);
  const file = `rechnung-${crypto.randomUUID()}.pdf`;
  const target = path.join(env.filesDir, file);
  try {
    fs.writeFileSync(target, pdf);
    transaction(() => {
      const { changes } = db.prepare('UPDATE settings SET next_number = next_number + 1 WHERE id = 1 AND next_number = ?').run(settings.next_number);
      if (!changes) throw new HttpError(409, 'Die Einstellungen wurden gerade geändert. Bitte erneut versuchen.');
      save(number, file, new Date().toISOString());
    });
  } catch (err) {
    fs.rmSync(target, { force: true });
    throw err;
  }
  return number;
}

router.post('/invoices/:id/finalize', wrap((req, res) => exclusive(async () => {
  const settings = getSettings();
  const invoice = find(req.params.id, settings);
  if (invoice.status !== 'draft') throw new HttpError(409, 'Die Rechnung ist schon abgeschlossen.');
  if (!settings.company_name || !settings.address) throw bad('Bitte zuerst in den Einstellungen deinen Namen und deine Adresse eintragen.');
  if (!settings.vat_mode) throw bad('Bitte zuerst in den Einstellungen festlegen, ob du Umsatzsteuer ausweist.');
  if (invoice.gross <= 0) throw bad('Der Gesamtbetrag muss größer als 0 sein.');
  if (!invoice.customer_address && invoice.gross > 25000) throw bad('Ab 250 € braucht die Rechnung die Adresse des Kunden.');
  const original = JSON.stringify(db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoice.id));
  const number = await issue(invoice, settings, {}, (nr, file, now) => {
    // Während das PDF entstand, darf niemand den Entwurf geändert haben.
    if (JSON.stringify(db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoice.id)) !== original) {
      throw new HttpError(409, 'Der Entwurf wurde gerade geändert. Bitte erneut versuchen.');
    }
    db.prepare(`UPDATE invoices SET status = 'final', number = ?, vat_mode = ?, vat_rate = ?, net = ?, vat = ?, gross = ?, pdf_file = ?, finalized_at = ? WHERE id = ?`)
      .run(nr, invoice.vat_mode, invoice.vat_rate, invoice.net, invoice.vat, invoice.gross, file, now, invoice.id);
  });
  res.json({ number });
})));

router.post('/invoices/:id/cancel', wrap((req, res) => exclusive(async () => {
  const settings = getSettings();
  const invoice = find(req.params.id, settings);
  if (invoice.status !== 'final' || invoice.kind !== 'invoice') throw new HttpError(409, 'Diese Rechnung kann nicht storniert werden.');
  const date = isoDate(req.body?.date, 'Datum');
  const storno = {
    ...invoice,
    kind: 'storno',
    date,
    service_date: invoice.service_date || formatDate(invoice.date),
    items: invoice.items.map((i) => ({ ...i, quantity: -i.quantity })),
    net: -invoice.net,
    vat: -invoice.vat || 0,
    gross: -invoice.gross,
  };
  const number = await issue(storno, settings, { cancelsNumber: invoice.number }, (nr, file, now) => {
    db.prepare(`INSERT INTO invoices (id, kind, status, number, customer_id, customer_name, customer_contact, customer_address, customer_email, date, service_date, due_date, items,
      vat_mode, vat_rate, net, vat, gross, pdf_file, cancels_id, created_at, finalized_at)
      VALUES (?, 'storno', 'final', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(crypto.randomUUID(), nr, storno.customer_id, storno.customer_name, storno.customer_contact, storno.customer_address, storno.customer_email, date, storno.service_date, date,
        JSON.stringify(storno.items), storno.vat_mode, storno.vat_rate, storno.net, storno.vat, storno.gross, file, invoice.id, now, now);
    db.prepare("UPDATE invoices SET status = 'cancelled' WHERE id = ?").run(invoice.id);
  });
  res.json({ number });
})));

/** Abgeschlossene Rechnungen kommen unverändert aus der Ablage, Entwürfe werden frisch erzeugt. */
async function loadPdf(id) {
  const settings = getSettings();
  const invoice = find(id, settings);
  const pdf = invoice.status === 'draft'
    ? await renderInvoice(invoice, settings, { draft: true })
    : fs.readFileSync(path.join(env.filesDir, invoice.pdf_file));
  return { invoice, pdf };
}

router.get('/invoices/:id/vorschau.png', wrap(async (req, res) => {
  const { pdf } = await loadPdf(req.params.id);
  res.type('png').send(await previewPdf(pdf));
}));

router.get('/invoices/:id/pdf', wrap(async (req, res) => {
  const { invoice, pdf } = await loadPdf(req.params.id);
  const name = `${invoice.kind === 'storno' ? 'Storno' : 'Rechnung'} ${invoice.number ?? 'Entwurf'}`.replace(/[^\p{L}\p{N} ._-]/gu, '-');
  res.removeHeader('Content-Security-Policy'); // stört sonst die PDF-Anzeige mancher Browser
  res.set('Content-Type', 'application/pdf');
  res.set('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(`${name}.pdf`)}`);
  res.send(pdf);
}));

export default router;
