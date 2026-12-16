import { Router } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import yazl from 'yazl';
import { db, getSettings } from '../db.js';
import { env } from '../env.js';
import { snapshot } from '../lib/backup.js';
import { bad, isoDate, wrap } from '../lib/http.js';
import { formatDate } from '../../shared/calc.js';
import { renderReport } from '../lib/report.js';

const router = Router();

// Excel würde Text, der mit = + - @ beginnt, als Formel ausführen.
const cell = (value) => {
  const s = String(value ?? '');
  return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replaceAll('"', '""')}"`;
};

function entriesCsv() {
  const rows = db.prepare(`
    SELECT e.*, i.number, c.name AS credit, (SELECT group_concat(a.name, ', ') FROM attachments a WHERE a.entry_id = e.id AND a.deleted_at IS NULL) AS files
    FROM entries e LEFT JOIN invoices i ON i.id = e.invoice_id LEFT JOIN customers c ON c.id = e.credit_customer_id
    WHERE e.deleted_at IS NULL ORDER BY e.date, e.created_at`).all();
  const lines = rows.map((e) => [
    formatDate(e.date),
    e.type === 'in' ? 'Einnahme' : 'Ausgabe',
    `${e.type === 'out' ? '-' : ''}${(e.amount / 100).toFixed(2).replace('.', ',')}`,
    cell(e.description), cell(e.number), cell(e.note), cell(e.files), cell(e.credit),
    e.credit_amount ? (e.credit_amount / 100).toFixed(2).replace('.', ',') : '',
  ].join(';'));
  return `﻿${['Datum;Art;Betrag;Beschreibung;Rechnung;Notiz;Anhänge;Guthaben von;Davon Guthaben', ...lines].join('\r\n')}\r\n`;
}

const today = () => new Date().toISOString().slice(0, 10);

router.get('/export/buchungen.csv', wrap((_req, res) => {
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="buchungen-${today()}.csv"`);
  res.send(entriesCsv());
}));

router.get('/export/uebersicht.pdf', wrap(async (req, res) => {
  const from = isoDate(req.query.from, 'Von');
  const to = isoDate(req.query.to, 'Bis');
  if (from > to) throw bad('Das Datum bei „Von“ muss vor dem Datum bei „Bis“ liegen.');
  const type = req.query.type ?? 'all';
  if (!['all', 'in', 'out'].includes(type)) throw bad('Ungültige Auswahl.');
  const entries = db.prepare(`
    SELECT type, date, amount, description FROM entries
    WHERE deleted_at IS NULL AND date BETWEEN ? AND ? AND (? = 'all' OR type = ?) ORDER BY date, created_at`).all(from, to, type, type);
  const pdf = await renderReport({ from, to, type, entries }, getSettings());
  res.set('Content-Type', 'application/pdf');
  res.set('Content-Disposition', `attachment; filename="uebersicht-${from}-bis-${to}.pdf"`);
  res.send(pdf);
}));

router.get('/export/backup.zip', wrap(async (_req, res) => {
  const copy = path.join(env.backupDir, `download-${crypto.randomUUID()}.tmp`);
  snapshot(copy);
  try {
    const zip = new yazl.ZipFile();
    res.set('Content-Type', 'application/zip');
    res.set('Content-Disposition', `attachment; filename="buchhaltung-backup-${today()}.zip"`);
    const done = new Promise((resolve, reject) => {
      zip.on('error', reject);
      res.on('close', resolve);
    });
    zip.addFile(copy, 'data/buchhaltung.db');
    for (const file of fs.readdirSync(env.filesDir)) zip.addFile(path.join(env.filesDir, file), `data/files/${file}`, { compress: false });
    zip.addBuffer(Buffer.from(entriesCsv()), 'buchungen.csv');
    zip.outputStream.pipe(res);
    zip.end();
    await done;
  } finally {
    fs.rmSync(copy, { force: true });
  }
}));

export default router;
