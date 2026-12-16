// Startet den echten Server mit leerem, temporärem Datenordner und spielt den Ablauf durch.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import sharp from 'sharp';
import { creditBalance, formatNumber, numberFrom, sumOf, totals } from '../shared/calc.js';
import { datesIn, findAmount, findDate, findMerchant, suggestEntry } from '../server/lib/scan.js';
import { findPaper, makePdf, rotateCorners, straighten } from '../src/lib/scanner.ts';
import { dateToIso, daysBetween, parseCents, parseNumber } from '../src/lib/money.ts';

const PORT = 3199;
const password = crypto.randomBytes(12).toString('hex');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'buchhaltung-test-'));
let server;
let renderInvoice;
let readText;
let cookie = '';

async function call(method, url, body) {
  const form = body instanceof FormData;
  const res = await fetch(`http://127.0.0.1:${PORT}/api${url}`, {
    method,
    headers: { cookie, ...(body && !form ? { 'Content-Type': 'application/json' } : {}) },
    body: form ? body : body && JSON.stringify(body),
  });
  const type = res.headers.get('content-type') ?? '';
  return { status: res.status, headers: res.headers, body: type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
}

before(async () => {
  process.env.DATA_DIR = path.join(dataDir, 'pdf');
  process.env.ADMIN_PASSWORD = password;
  ({ renderInvoice } = await import('../server/lib/pdf.js'));
  ({ readText } = await import('../server/lib/ocr.js'));
  server = spawn(process.execPath, ['server/index.js'], {
    env: { ...process.env, PORT, HOST: '127.0.0.1', DATA_DIR: dataDir, ADMIN_USERNAME: 'test', ADMIN_PASSWORD: password, TRUST_PROXY: '1' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise((resolve, reject) => {
    server.stdout.on('data', (d) => String(d).includes('läuft') && resolve());
    server.on('exit', () => reject(new Error('Server beendet')));
  });
});

after(async () => {
  const exited = new Promise((resolve) => server.once('exit', resolve));
  server.kill();
  await exited;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const invoiceBody = (extra = {}) => ({
  customer_name: 'Müller & Söhne', customer_contact: 'Eva Müller', customer_address: 'Weg 1\n34117 Kassel', date: '2026-12-15', due_date: '2026-12-29', service_date: '',
  items: [{ description: 'Fotos', quantity: 2.5, unit: 'Std.', unit_price: 8000 }], intro_text: '', outro_text: '', ...extra,
});

test('Beträge werden deutsch gelesen', () => {
  assert.equal(parseCents('1.234,56'), 123456);
  assert.equal(parseCents('12.50'), 1250);
  assert.equal(parseCents('1.234'), 123400);
  assert.equal(parseCents('-5,5 €'), -550);
  assert.equal(parseCents('1,23,4'), null);
  assert.equal(parseCents('1,234'), null);
  assert.equal(parseCents('abc'), null);
  assert.equal(parseNumber('0,125', 3), 0.125);
});

test('Summen und Nummern', () => {
  assert.deepEqual(totals([{ quantity: 1.5, unit_price: 3333 }], 'vat', 19), { net: 5000, vat: 950, gross: 5950 });
  assert.deepEqual(totals([{ quantity: -1.5, unit_price: 3333 }], 'vat', 19), { net: -5000, vat: -950, gross: -5950 });
  assert.equal(formatNumber('RE-{JAHR}-{NR4}', 7, '2026-12-15'), 'RE-2026-0007');
});

test('Laufende Nummer wird aus fremden Rechnungen gelesen', () => {
  assert.equal(numberFrom('RE-{JAHR}-{NR4}', 'RE-2026-0005'), 5);
  assert.equal(numberFrom('RE-{JAHR}-{NR4}', 'XY-5'), null);
});

const toLines = (text) => text.split('\n').map((l) => ({ text: l, blocks: l.split(/ {2,}/).map((t, x) => ({ x, text: t })) }));

test('Beträge, Daten und Namen aus Belegtext', () => {
  const amount = (text) => findAmount([toLines(text)]);
  assert.equal(amount('Pizza  8,50\nCola  3,50\nGesamt  12,00\nGegeben  50,00\nRückgeld  38,00'), 1200);
  assert.equal(amount('Nettobetrag  100,00 €\nMwSt 19 %  19,00 €\nRechnungsbetrag  119,00 €'), 11900);
  assert.equal(amount('Zu zahlen\n1.234,56 EUR'), 123456);
  assert.equal(amount('Datum 12.11.2025\nKein Betrag'), null);
  assert.deepEqual(datesIn('am 4. März 2025, 05.06.24 und 31.02.2025'), ['2024-06-05', '2025-03-04']);
  assert.equal(findDate(toLines('Bestelldatum 01.01.2025\nRechnungsdatum 04.01.2025')), '2025-01-04');
  assert.equal(findMerchant(toLines('krause.productions  Nord Technik GmbH\nRechnung'), ['krause.productions']), 'Nord Technik GmbH');
});

test('Kurze Rechnungsnummer macht aus einem Kassenbon keine Einnahme', () => {
  const settings = { company_name: 'Mein Studio', address: 'Weg 1', iban: 'DE00 1234' };
  const known = [{ id: 'kurz', number: '12' }, { id: 'lang', number: 'RE-2026-0005' }];
  const scan = (text) => suggestEntry([toLines(text)], settings, known);
  const receipt = scan('Tankstelle Nord\n03.12.2025\nGesamt  12,00');
  assert.deepEqual([receipt.type, receipt.amount, receipt.invoice_id], ['out', 1200, null]);
  assert.equal(scan('Zahlungseingang RE-2026-0005, danke').invoice_id, 'lang');
  assert.equal(scan('Beleg RE-2026-00051').invoice_id, null);
});

test('Datumshelfer', () => {
  assert.equal(dateToIso('28.10.2026'), '2026-10-28');
  assert.equal(dateToIso('01.10.2026 bis 05.10.2026'), null);
  assert.equal(daysBetween('2026-03-20', '2026-04-03'), 14);
});

test('Datenbank der Vorversion wird umgestellt', async () => {
  const dir = path.join(dataDir, 'alt');
  fs.mkdirSync(dir);
  const old = new DatabaseSync(path.join(dir, 'buchhaltung.db'));
  old.exec(`CREATE TABLE customers (id TEXT PRIMARY KEY, name TEXT NOT NULL, address TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, deleted_at TEXT);
    CREATE TABLE entries (id TEXT PRIMARY KEY, type TEXT, date TEXT, amount INTEGER, description TEXT, note TEXT, invoice_id TEXT, created_at TEXT, updated_at TEXT, deleted_at TEXT);
    INSERT INTO entries VALUES ('e', 'in', '2026-01-01', 100, 'x', '', NULL, '', '', NULL);
    INSERT INTO customers VALUES ('a', 'Firma', 'Ansprechpartner: Eva\nWeg 1\n12345 Ort', '', '', NULL), ('b', 'Andere', 'Weg 2', '', '', NULL);
    PRAGMA user_version = 1`);
  old.close();
  for (let i = 0; i < 2; i++) {
    const run = spawn(process.execPath, ['-e', "import('./server/db.js')"], { env: { ...process.env, DATA_DIR: dir, ADMIN_PASSWORD: password }, stdio: 'inherit' });
    assert.equal(await new Promise((resolve) => run.on('exit', resolve)), 0);
  }
  const db = new DatabaseSync(path.join(dir, 'buchhaltung.db'));
  const rows = db.prepare('SELECT contact, address, phone FROM customers ORDER BY id').all().map((r) => ({ ...r }));
  assert.deepEqual({ ...db.prepare('SELECT amount, credit_customer_id FROM entries').get() }, { amount: 100, credit_customer_id: null });
  db.close();
  assert.deepEqual(rows, [{ contact: 'Eva', address: 'Weg 1\n12345 Ort', phone: '' }, { contact: '', address: 'Weg 2', phone: '' }]);
});

test('Umstellung nimmt nur automatisch gebuchte Rechnungen aus den Buchungen', async () => {
  const dir = path.join(dataDir, 'trennen');
  const start = async () => {
    const run = spawn(process.execPath, ['-e', "import('./server/db.js')"], { env: { ...process.env, DATA_DIR: dir, ADMIN_PASSWORD: password }, stdio: 'inherit' });
    assert.equal(await new Promise((resolve) => run.on('exit', resolve)), 0);
  };
  await start();
  const db = new DatabaseSync(path.join(dir, 'buchhaltung.db'));
  const invoice = (id, imported) => db.prepare("INSERT INTO invoices (id, status, number, customer_name, date, due_date, items, gross, imported, created_at) VALUES (?, 'final', ?, 'Firma', '2026-01-01', '2026-01-15', '[]', 100, ?, 't1')").run(id, id, imported);
  invoice('import', 1);
  invoice('eigene', 0);
  const entry = (id, description, invoiceId, created, updated = created, note = '', type = 'in') => db.prepare('INSERT INTO entries (id, type, date, amount, description, note, invoice_id, created_at, updated_at) VALUES (?, ?, \'2026-01-01\', 100, ?, ?, ?, ?, ?)').run(id, type, description, note, invoiceId, created, updated);
  const file = (id) => db.prepare("INSERT INTO attachments (id, entry_id, name, mime, size, file, created_at) VALUES (?, ?, 'r.pdf', 'application/pdf', 1, ?, '')").run(id, id, id);
  entry('auto-import', 'Rechnung import, Firma', 'import', 't1');
  entry('auto-pdf', 'Rechnung RE-1, Firma', null, 't2'); file('auto-pdf');
  entry('spaeter-gebucht', 'Rechnung import, Firma', 'import', 't3');
  entry('eigene-zahlung', 'Rechnung eigene, Firma', 'eigene', 't1');
  entry('geaendert', 'Rechnung RE-2, Firma', null, 't2', 't4'); file('geaendert');
  entry('ohne-pdf', 'Rechnung RE-3, Firma', null, 't2');
  entry('ausgabe', 'Rechnung RE-4, Firma', null, 't2', 't2', '', 'out'); file('ausgabe');
  db.exec("INSERT INTO customers (id, name, created_at) VALUES ('k', 'Firma', ''); INSERT INTO entries (id, type, date, amount, description, credit_customer_id, created_at, updated_at) VALUES ('guthaben', 'in', '2026-01-01', 500, 'Paket', 'k', 't5', 't5')");
  db.exec('PRAGMA user_version = 4');
  db.close();
  await start();
  const after = new DatabaseSync(path.join(dir, 'buchhaltung.db'));
  assert.deepEqual(after.prepare('SELECT id FROM entries WHERE deleted_at IS NOT NULL ORDER BY id').all().map((e) => e.id), ['auto-import', 'auto-pdf']);
  assert.deepEqual(after.prepare('SELECT id FROM invoices WHERE paid_at IS NOT NULL').all().map((i) => i.id), ['import'], 'bleibt als bezahlt erkennbar');
  assert.equal(after.prepare("SELECT credit_amount FROM entries WHERE id = 'guthaben'").get().credit_amount, 500, 'bisheriges Guthaben bleibt in voller Höhe');
  after.close();
});

test('Ohne Login kommt niemand an Daten', async () => {
  for (const url of ['/entries', '/invoices', '/customers', '/credit-uses', '/settings', '/export/backup.zip', '/export/buchungen.csv', '/export/uebersicht.pdf?from=2026-01-01&to=2026-12-31', '/attachments/x', '/invoices/x/pdf', '/invoices/x/vorschau.png']) {
    assert.equal((await call('GET', url)).status, 401, url);
  }
  assert.equal((await call('POST', '/login', { username: 'test', password: 'falsch' })).status, 401);
  cookie = 'krause_buchhaltung=99999999999999.gefaelscht';
  assert.equal((await call('GET', '/entries')).status, 401);
  const ok = await call('POST', '/login', { username: 'test', password });
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get('set-cookie'), /HttpOnly.*SameSite=Strict/i);
  cookie = ok.headers.get('set-cookie').split(';')[0];
  assert.equal((await call('GET', '/entries')).status, 200);
});

test('Buchungen: anlegen, anhängen, löschen, wiederherstellen', async () => {
  const entry = { type: 'out', date: '2026-12-01', amount: 4990, description: '=Speicherkarte', note: '' };
  assert.equal((await call('POST', '/entries', { ...entry, amount: 49.9 })).status, 400);
  assert.equal((await call('POST', '/entries', { ...entry, date: '2026-02-31' })).status, 400);
  const { body: { id } } = await call('POST', '/entries', entry);

  const bad = new FormData();
  bad.append('files', new Blob(['<script>alert(1)</script>']), 'boese.pdf');
  assert.equal((await call('POST', `/entries/${id}/attachments`, bad)).status, 400);

  const content = '%PDF-1.4 Beleg';
  const good = new FormData();
  good.append('files', new Blob([content]), 'Beleg für Müller.pdf');
  assert.equal((await call('POST', `/entries/${id}/attachments`, good)).status, 201);
  const [saved] = (await call('GET', '/entries')).body;
  assert.equal(saved.attachments[0].name, 'Beleg für Müller.pdf');
  const file = await call('GET', `/attachments/${saved.attachments[0].id}`);
  assert.equal(file.headers.get('content-type'), 'application/pdf');
  assert.equal(file.body.toString(), content);

  const many = new FormData();
  for (let i = 0; i < 11; i++) many.append('files', new Blob([content]), `${i}.pdf`);
  assert.equal((await call('POST', `/entries/${id}/attachments`, many)).status, 400, 'zu viele Dateien');

  await call('DELETE', `/entries/${id}`);
  assert.equal((await call('GET', '/entries')).body.length, 0);
  await call('POST', `/entries/${id}/restore`);
  assert.equal((await call('GET', '/entries')).body.length, 1);

  const csv = (await call('GET', '/export/buchungen.csv')).body.toString();
  assert.match(csv, /01\.12\.2026;Ausgabe;-49,90;"'=Speicherkarte"/);
});

test('Rechnung: Entwurf, Abschluss, Zahlung, Storno', async () => {
  const { body: { id } } = await call('POST', '/invoices', invoiceBody());
  assert.equal((await call('POST', `/invoices/${id}/finalize`)).status, 400, 'ohne Absender gesperrt');
  const { body: settings } = await call('GET', '/settings');
  assert.equal((await call('PUT', '/settings', { ...settings, company_name: 'Test', address: 'Straße 1\n12345 Ort', vat_mode: 'vat' })).status, 200);

  const draft = await call('GET', `/invoices/${id}/pdf`);
  assert.equal(draft.body.subarray(0, 5).toString(), '%PDF-');
  assert.equal((await call('POST', '/entries', { type: 'in', date: '2026-12-15', amount: 100, description: 'x', invoice_id: id })).status, 400, 'Entwurf nicht verknüpfbar');

  // Gleichzeitiger Doppelklick darf nur eine Nummer verbrauchen.
  const results = await Promise.all([call('POST', `/invoices/${id}/finalize`), call('POST', `/invoices/${id}/finalize`)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  assert.equal((await call('GET', '/settings')).body.next_number, 2);
  assert.equal((await call('PUT', `/invoices/${id}`, invoiceBody())).status, 409);
  assert.equal((await call('DELETE', `/invoices/${id}`)).status, 409);

  const before = (await call('GET', `/invoices/${id}/pdf`)).body;
  await call('PUT', '/settings', { ...(await call('GET', '/settings')).body, company_name: 'Anders', vat_mode: 'klein' });
  assert.deepEqual((await call('GET', `/invoices/${id}/pdf`)).body, before, 'PDF bleibt unverändert');
  const find = async () => (await call('GET', '/invoices')).body.find((i) => i.id === id);
  let invoice = await find();
  assert.deepEqual([invoice.number, invoice.net, invoice.vat, invoice.gross], ['RE-2026-0001', 20000, 3800, 23800]);

  const booked = (await call('GET', '/entries')).body.length;
  assert.equal((await call('POST', `/invoices/${id}/paid`)).status, 200);
  assert.equal((await find()).paid, 23800);
  assert.equal((await call('GET', '/entries')).body.length, booked, 'Markieren bucht nichts');
  await call('POST', `/invoices/${id}/unpaid`);
  assert.equal((await find()).paid, 0);
  await call('POST', '/entries', { type: 'in', date: '2026-12-16', amount: 23800, description: 'Zahlung', invoice_id: id });
  assert.equal((await find()).paid, 23800);
  assert.equal((await call('POST', `/invoices/${id}/hide`)).status, 409, 'nur stornierte lassen sich ausblenden');

  const storno = await call('POST', `/invoices/${id}/cancel`, { date: '2026-12-17' });
  assert.equal(storno.body.number, 'RE-2026-0002');
  assert.equal((await find()).status, 'cancelled');
  assert.equal((await call('POST', `/invoices/${id}/cancel`, { date: '2026-12-17' })).status, 409);
  const pair = async () => (await call('GET', '/invoices')).body.filter((i) => i.id === id || i.cancels_id === id);
  const reversal = (await pair()).find((i) => i.kind === 'storno');
  assert.equal(reversal.gross, -23800);

  // Löschen aus der Ansicht nimmt beide zusammen weg, PDF und Zahlung bleiben
  assert.equal((await call('POST', `/invoices/${id}/hide`)).status, 200);
  assert.deepEqual((await pair()).map((i) => Boolean(i.hidden_at)), [true, true]);
  assert.equal((await call('GET', `/invoices/${id}/pdf`)).status, 200);
  assert.equal((await find()).paid, 23800);
  assert.equal((await call('POST', `/invoices/${reversal.id}/show`)).status, 200);
  assert.deepEqual((await pair()).map((i) => Boolean(i.hidden_at)), [false, false]);
});

test('Schon vergebene Nummer wird abgelehnt', async () => {
  const { body: settings } = await call('GET', '/settings');
  await call('PUT', '/settings', { ...settings, next_number: 1 });
  const { body: { id } } = await call('POST', '/invoices', invoiceBody());
  assert.equal((await call('POST', `/invoices/${id}/finalize`)).status, 409);
  await call('PUT', '/settings', settings);
  assert.equal((await call('POST', `/invoices/${id}/finalize`)).body.number, 'RE-2026-0003');
});

test('Eigene Rechnung hochladen, auslesen und übernehmen', async () => {
  // Das eigene Layout entspricht der alten Vorlage, also dient ein selbst erzeugtes PDF als Beispiel.
  const { body: before } = await call('GET', '/settings');
  await call('PUT', '/settings', { ...before, vat_mode: 'klein' });
  const { body: { id } } = await call('POST', '/invoices', invoiceBody({ customer_email: 'kunde@example.com', items: [{ description: 'Konzertfotos', quantity: 1, unit: 'Stück', unit_price: 41100 }] }));
  const { body: { number } } = await call('POST', `/invoices/${id}/finalize`);
  const pdf = (await call('GET', `/invoices/${id}/pdf`)).body;
  const upload = (data) => {
    const form = new FormData();
    if (data) form.append('data', JSON.stringify(data));
    form.append('file', new Blob([pdf]), 'alt.pdf');
    return form;
  };
  const { body: scan } = await call('POST', '/scan?as=invoice', upload());
  assert.deepEqual(
    [scan.number, scan.date, scan.gross, scan.klein, scan.payment_days, scan.customer_name, scan.customer_contact, scan.customer_address, scan.customer_email, scan.description],
    [number, '2026-12-15', 41100, true, 14, 'Müller & Söhne', 'Eva Müller', 'Weg 1\n34117 Kassel', 'kunde@example.com', 'Konzertfotos'],
  );
  assert.equal(scan.sender.company_name, 'Anders');
  const asEntry = (await call('POST', '/scan?as=entry', upload())).body;
  assert.deepEqual([asEntry.type, asEntry.amount, asEntry.invoice_id], ['in', 41100, id]);

  // Noch unbekannte eigene Rechnung: keine Ausgabe, sondern zum Übernehmen vorgeschlagen
  const ownPdf = await renderInvoice({ ...invoiceBody(), kind: 'invoice', number: 'RE-2025-0099', vat_mode: 'klein', net: 20000, vat: 0, gross: 20000 },
    { ...before, company_name: 'Anders' });
  const ownForm = new FormData();
  ownForm.append('file', new Blob([ownPdf]), 'eigen.pdf');
  const ownScan = (await call('POST', '/scan?as=entry', ownForm)).body;
  assert.deepEqual([ownScan.type, ownScan.own_invoice, ownScan.invoice_id], ['in', true, null]);

  // Steht der eigene Name beim Empfänger, bleibt es ein Einkauf
  const purchase = await renderInvoice({ ...invoiceBody({ customer_name: 'Anders' }), kind: 'invoice', number: 'R-778', vat_mode: 'klein', net: 20000, vat: 0, gross: 20000 },
    { ...before, company_name: 'Fototechnik Nord GmbH', iban: '' });
  const purchaseForm = new FormData();
  purchaseForm.append('file', new Blob([purchase]), 'einkauf.pdf');
  const purchaseScan = (await call('POST', '/scan?as=entry', purchaseForm)).body;
  assert.deepEqual([purchaseScan.type, purchaseScan.own_invoice, purchaseScan.description], ['out', false, 'Fototechnik Nord GmbH']);

  const data = { ...scan, due_date: '2026-12-29' };
  const entriesBefore = (await call('GET', '/entries')).body;
  assert.equal((await call('POST', '/invoices/import', upload(data))).status, 409, 'Nummer doppelt');
  assert.equal((await call('POST', '/invoices/import', upload(null))).status, 400, 'ohne Angaben');
  const { body: created } = await call('POST', '/invoices/import', upload({ ...data, number: 'RE-2026-0040' }));
  const saved = (await call('GET', '/invoices')).body.find((i) => i.id === created.id);
  assert.deepEqual([saved.imported, saved.gross, saved.paid, saved.status], [1, 41100, 0, 'final']);
  assert.deepEqual((await call('GET', '/entries')).body, entriesBefore, 'Rechnungen legen von selbst keine Buchung an');
  assert.deepEqual((await call('GET', `/invoices/${created.id}/pdf`)).body, pdf, 'Original-PDF bleibt');
  const preview = await call('GET', `/invoices/${created.id}/vorschau.png`);
  assert.equal(preview.headers.get('content-type'), 'image/png');
  const { width, height } = await sharp(preview.body).metadata();
  assert.ok(height === 1200 && width > 800, `Vorschau ${width}x${height}`);
  assert.equal((await call('GET', '/settings')).body.next_number, 41);
});

test('Foto eines Kassenbons wird gelesen', async () => {
  const rows = ['Ristorante Bella Vista', 'Inh. M. Rossi', '34117 Kassel', '', '03.12.2025  19:42 Uhr', '', 'Pizza Margherita    8,50', 'Apfelschorle        3,50', '', 'Gesamtbetrag EUR   12,00', 'Gegeben Bar        20,00', 'Rückgeld            8,00'];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="760"><rect width="800" height="760" fill="#eee"/>${rows.map((r, i) => `<text x="50" y="${90 + i * 52}" font-family="Courier New, monospace" font-size="38" xml:space="preserve">${r}</text>`).join('')}</svg>`;
  const photo = await sharp(await sharp(Buffer.from(svg)).png().toBuffer()).rotate(3, { background: '#654' }).jpeg().toBuffer();
  const form = new FormData();
  form.append('file', new Blob([photo]), 'bon.jpg');
  const { body } = await call('POST', '/scan?as=entry', form);
  assert.deepEqual([body.type, body.date, body.amount, body.description], ['out', '2025-12-03', 1200, 'Ristorante Bella Vista']);
  const broken = new FormData();
  broken.append('file', new Blob(['%PDF-1.4 kaputt']), 'kaputt.pdf');
  assert.equal((await call('POST', '/scan', broken)).status, 422);
});

test('Scanner findet das Blatt, zieht es gerade und macht ein lesbares PDF', async () => {
  const receipt = ['Ristorante Test', 'Teststr. 5', '03.12.2025 12:30', 'Pizza        8,50', 'Cola         3,50', 'Gesamt EUR  12,00'];
  const corners = [[300, 160], [1180, 280], [1100, 1120], [180, 980]];
  const [[ax, ay], [bx, by], , [dx, dy]] = corners;
  // Schräg liegendes Blatt auf dunklem Tisch
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1400" height="1250"><rect width="1400" height="1250" fill="#5a4030"/>
    <polygon points="${corners.join(' ')}" fill="#f4f1ea"/><g transform="matrix(${(bx - ax) / 880} ${(by - ay) / 880} ${(dx - ax) / 820} ${(dy - ay) / 820} ${ax} ${ay})">
    ${receipt.map((r, i) => `<text x="60" y="${110 + i * 90}" font-family="Courier New, monospace" font-size="48" font-weight="bold" fill="#222" xml:space="preserve">${r}</text>`).join('')}</g></svg>`;
  const pixels = async (width) => {
    const { data, info } = await sharp(Buffer.from(svg)).resize(width).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    return { data: new Uint8ClampedArray(data), width: info.width, height: info.height };
  };
  const found = findPaper(await pixels(350));
  found.forEach((p, i) => assert.ok(Math.hypot(p.x * 4 - corners[i][0], p.y * 4 - corners[i][1]) < 20, `Ecke ${i}`));
  assert.equal(findPaper({ data: new Uint8ClampedArray(200 * 200 * 4).fill(120), width: 200, height: 200 }), null, 'leeres Bild');

  const sheet = straighten(await pixels(1400), found.map((p) => ({ x: p.x * 4, y: p.y * 4 })));
  const turned = straighten(await pixels(1400), rotateCorners(found.map((p) => ({ x: p.x * 4, y: p.y * 4 }))));
  assert.deepEqual([turned.width, turned.height], [sheet.height, sheet.width]);
  const jpeg = new Uint8Array(await sharp(Buffer.from(sheet.data.buffer), { raw: { width: sheet.width, height: sheet.height, channels: 4 } }).removeAlpha().jpeg().toBuffer());
  const page = { jpeg, width: sheet.width, height: sheet.height };
  const form = new FormData();
  form.append('file', new Blob([makePdf([page, page])]), 'Scan.pdf');
  const { status, body } = await call('POST', '/scan?as=entry', form);
  assert.equal(status, 200);
  assert.deepEqual([body.type, body.amount, body.date], ['out', 1200, '2025-12-03']);
});

test('Kunde mit Ansprechpartner und Telefon', async () => {
  const data = { name: 'Testkunde', contact: 'Eva', address: 'Weg 1', email: 'a@example.com', phone: '0561 123' };
  const { body: { id } } = await call('POST', '/customers', data);
  assert.deepEqual((await call('GET', '/customers')).body.find((c) => c.id === id), { id, ...data });
  await call('PUT', `/customers/${id}`, { ...data, phone: '0561 999' });
  assert.equal((await call('GET', '/customers')).body.find((c) => c.id === id).phone, '0561 999');
});

test('Guthaben: einzahlen, in Teilen abziehen, nie unter null', async () => {
  const customer = async (name) => (await call('POST', '/customers', { name })).body.id;
  const [a, b] = [await customer('Guthaben A'), await customer('Guthaben B')];
  const pay = { type: 'in', date: '2023-01-10', amount: 100000, description: 'Paket', credit_customer_id: a };
  const use = (amount, extra) => ({ customer_id: a, date: '2023-01-15', amount, description: 'Shooting', ...extra });
  const balance = async (id) => creditBalance((await call('GET', '/entries')).body, (await call('GET', '/credit-uses')).body, id);

  assert.equal((await call('POST', '/credit-uses', use(100))).status, 409, 'ohne Einzahlung');
  assert.equal((await call('POST', '/entries', { ...pay, type: 'out' })).status, 400, 'Ausgabe ist kein Guthaben');
  assert.equal((await call('POST', '/entries', { ...pay, credit_customer_id: 'fremd' })).status, 400);
  const { body: { id: paid } } = await call('POST', '/entries', pay);
  const { body: { id: first } } = await call('POST', '/credit-uses', use(20000));
  assert.equal((await call('POST', '/credit-uses', use(15000))).status, 201);
  assert.equal((await call('POST', '/credit-uses', use(10000))).status, 201);
  assert.equal(await balance(a), 55000);
  assert.equal(await balance(b), 0);

  assert.equal((await call('POST', '/credit-uses', use(55001))).status, 409, 'mehr als übrig');
  assert.equal((await call('PUT', `/credit-uses/${first}`, use(75001))).status, 409);
  assert.equal(await balance(a), 55000, 'abgelehnte Änderungen hinterlassen nichts');
  assert.equal((await call('PUT', `/credit-uses/${first}`, use(75000))).status, 200);
  assert.equal(await balance(a), 0);

  // Die Einzahlung darf nicht unter das schon Abgezogene fallen, auf keinem Weg.
  assert.equal((await call('PUT', `/entries/${paid}`, { ...pay, amount: 99999 })).status, 409);
  assert.equal((await call('PUT', `/entries/${paid}`, { ...pay, credit_customer_id: b })).status, 409);
  assert.equal((await call('PUT', `/entries/${paid}`, { ...pay, credit_customer_id: null })).status, 409);
  assert.equal((await call('DELETE', `/entries/${paid}`)).status, 409);
  assert.equal((await call('DELETE', `/customers/${a}`)).status, 409);

  // Gelöschter Abzug gibt das Guthaben zurück. Wiederherstellen geht nur, solange es reicht.
  assert.equal((await call('DELETE', `/credit-uses/${first}`)).status, 200);
  assert.equal(await balance(a), 75000);
  await call('POST', '/credit-uses', use(50000));
  assert.equal((await call('POST', `/credit-uses/${first}/restore`)).status, 409);
  assert.equal((await call('POST', '/entries', { ...pay, amount: 50000 })).status, 201, 'nachzahlen');
  assert.equal((await call('POST', `/credit-uses/${first}/restore`)).status, 200);
  assert.equal(await balance(a), 0);
  assert.equal((await call('DELETE', `/customers/${b}`)).status, 200, 'ohne Guthaben löschbar');

  // Ein Abzug bewegt kein Geld: nur die zwei Einzahlungen stehen in den Buchungen.
  const entries = (await call('GET', '/entries')).body.filter((e) => e.date.startsWith('2023'));
  assert.deepEqual([entries.length, sumOf(entries, 'in'), entries[0].credit_customer_name], [2, 150000, 'Guthaben A']);
});

test('Einnahme lässt sich in Leistung und Guthaben aufteilen', async () => {
  const { body: { id: customer } } = await call('POST', '/customers', { name: 'Teil und Teil' });
  const pay = { type: 'in', date: '2022-05-01', amount: 100000, description: 'Rechnung', credit_customer_id: customer, credit_amount: 40000 };
  assert.equal((await call('POST', '/entries', { ...pay, credit_amount: 100001 })).status, 400, 'mehr Guthaben als Geld');
  assert.equal((await call('POST', '/entries', { ...pay, credit_amount: 0 })).status, 400);
  const { body: { id } } = await call('POST', '/entries', pay);
  const entry = async () => (await call('GET', '/entries')).body.find((e) => e.id === id);
  const balance = async () => creditBalance((await call('GET', '/entries')).body, (await call('GET', '/credit-uses')).body, customer);
  assert.deepEqual([(await entry()).amount, (await entry()).credit_amount, await balance()], [100000, 40000, 40000]);

  const use = (amount) => call('POST', '/credit-uses', { customer_id: customer, date: '2022-05-02', amount, description: 'Shooting' });
  assert.equal((await use(40001)).status, 409, 'nur der Guthabenteil zählt');
  assert.equal((await use(30000)).status, 201);
  assert.equal((await call('PUT', `/entries/${id}`, { ...pay, credit_amount: 29999 })).status, 409, 'nicht unter das schon Abgezogene');
  assert.equal(await balance(), 10000);
  assert.equal((await call('PUT', `/entries/${id}`, { ...pay, credit_amount: undefined })).status, 200);
  assert.equal(await balance(), 70000, 'ohne Angabe ist alles Guthaben');
  assert.match((await call('GET', '/export/buchungen.csv')).body.toString(), /Teil und Teil";1000,00/);
});

test('Übersicht als PDF enthält genau den Zeitraum', async () => {
  for (const [type, date, amount, description] of [['out', '2024-02-29', 1100, 'Davor'], ['out', '2024-03-01', 1250, 'Erster Tag'], ['in', '2024-03-31', 50000, 'Letzter Tag'], ['out', '2024-04-01', 1300, 'Danach']]) {
    assert.equal((await call('POST', '/entries', { type, date, amount, description })).status, 201);
  }
  const textOf = async (query) => {
    const res = await call('GET', `/export/uebersicht.pdf?${query}`);
    assert.equal(res.status, 200);
    return (await readText(res.body, 'application/pdf')).flat().map((l) => l.text).join('\n');
  };
  const all = await textOf('from=2024-03-01&to=2024-03-31');
  for (const part of ['01.03.2024 bis 31.03.2024', 'Erster Tag', 'Letzter Tag', '−12,50', '+500,00', '+487,50']) assert.ok(all.includes(part), part);
  assert.equal(all.match(/BESCHREIBUNG/g).length, 1, 'eine gemeinsame Tabelle');
  assert.ok(!/Davor|Danach/.test(all));
  const costs = await textOf('from=2024-03-01&to=2024-03-31&type=out');
  assert.ok(costs.includes('Erster Tag') && !costs.includes('Letzter Tag'));
  assert.equal((await call('GET', '/export/uebersicht.pdf?from=2024-04-01&to=2024-03-01')).status, 400);
  assert.equal((await call('GET', '/export/uebersicht.pdf?from=quatsch&to=2024-03-01')).status, 400);
});

test('Backups sind vollständig und lesbar', async () => {
  const zip = await call('GET', '/export/backup.zip');
  assert.equal(zip.body.subarray(0, 2).toString(), 'PK');
  for (const name of ['data/buchhaltung.db', 'buchungen.csv', 'data/files/beleg-', 'data/files/rechnung-']) assert.ok(zip.body.includes(name), name);
  await new Promise((resolve) => setTimeout(resolve, 300)); // der Server räumt erst nach dem Download auf
  const daily = fs.readdirSync(path.join(dataDir, 'backups'));
  assert.equal(daily.length, 1, 'nur das Tagesbackup, keine Reste');
  const db = new DatabaseSync(path.join(dataDir, 'backups', daily[0]), { readOnly: true });
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  db.close();
});

test('Login im offenen Netz: Sperre, gefälschte Absender, Cookies', async () => {
  const login = (pass, headers) => fetch(`http://127.0.0.1:${PORT}/api/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ username: 'test', password: pass }),
  });
  // Der Angreifer erfindet jedes Mal eine neue Adresse. Der Proxy hängt die echte hinten an, nur die zählt.
  for (let i = 0; i < 10; i++) assert.equal((await login('falsch', { 'X-Forwarded-For': `1.2.3.${i}, 203.0.113.7` })).status, 401);
  assert.equal((await login(password, { 'X-Forwarded-For': '9.9.9.9, 203.0.113.7' })).status, 429);
  // Wechselnde IPv6-Adressen desselben Anschlusses
  for (let i = 1; i <= 10; i++) await login('falsch', { 'X-Forwarded-For': `2001:db8:1:2::${i}` });
  assert.equal((await login(password, { 'X-Forwarded-For': '2001:db8:1:2:aaaa::1' })).status, 429);
  // Andere Anschlüsse bleiben frei, und über HTTPS ist das Cookie nur für HTTPS gültig
  const ok = await login(password, { 'X-Forwarded-For': '198.51.100.1', 'X-Forwarded-Proto': 'https' });
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get('set-cookie'), /HttpOnly; Secure; SameSite=Strict/);
  assert.ok(ok.headers.get('strict-transport-security'));
  // Verlängertes Ablaufdatum macht die Signatur ungültig
  const [, value] = ok.headers.get('set-cookie').match(/=(.*?);/);
  const forged = `krause_buchhaltung=9${value}`;
  assert.equal((await fetch(`http://127.0.0.1:${PORT}/api/entries`, { headers: { cookie: forged } })).status, 401);
});
