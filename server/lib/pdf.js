// Gemeinsames PDF-Grundgerüst und Rechnungslayout nach der bisherigen Vorlage
// (Maße in Punkt, y-Werte sind Grundlinien).
import fs from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import { projectRoot } from '../env.js';
import { formatDate, formatEuro, lineTotal } from './invoice.js';

const assets = path.join(projectRoot, 'server', 'assets');
const FONT = fs.readFileSync(path.join(assets, 'NotoSans-Regular.ttf'));
const FONT_BOLD = fs.readFileSync(path.join(assets, 'NotoSans-Bold.ttf'));
const LOGO = fs.readFileSync(path.join(assets, 'logo.png'));

export const INK = '#111827';
export const NAVY = '#0b2b5c';
const BODY = '#334155';
export const SOFT = '#475569';
export const MUTED = '#64748b';
const LINE = '#dbe4ef';
const LINE_LIGHT = '#e5eaf1';
export const LEFT = 42;
export const RIGHT = 553.3;
export const WIDTH = RIGHT - LEFT;
const META_LEFT = 318.3;
const TEXT_RIGHT = 553.3;
export const BOTTOM = 765;
export const LEADING = 13.5;

const quantity = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 3 });
const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);
const lines = (value) => String(value ?? '').split('\n').map((l) => l.trim()).filter(Boolean);

/** Leeres A4-Dokument mit Schriften, Schreibhilfen, Logo und Fußzeile. done liefert das fertige PDF. */
export function openDocument(title, settings) {
  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: 40, left: LEFT, right: 40, bottom: 0 },
    bufferPages: true,
    info: { Title: title, Author: settings.company_name },
  });
  const done = new Promise((resolve, reject) => {
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  doc.registerFont('regular', FONT);
  doc.registerFont('bold', FONT_BOLD);

  /** Schreibt Text mit der ersten Grundlinie auf y und gibt die Höhe zurück. */
  const write = (value, x, y, { size = 10, bold = false, color = INK, width = WIDTH, align = 'left' } = {}) => {
    doc.font(bold ? 'bold' : 'regular').fontSize(size).fillColor(color);
    const options = { width, align, lineGap: size === 10 ? LEADING - doc.currentLineHeight(true) : 0, features: { liga: false } };
    const height = doc.heightOfString(value, options);
    doc.text(value, x, y, { ...options, baseline: 'alphabetic' });
    return height;
  };
  const right = (value, edge, y, options = {}) => write(value, edge - 200, y, { width: 200, align: 'right', ...options });
  const rule = (y, from = LEFT, color = LINE) => doc.moveTo(from, y).lineTo(RIGHT, y).lineWidth(0.75).strokeColor(color).stroke();
  const logo = () => doc.image(LOGO, 72.5, 60.5, { width: 170 });

  /** Zum Schluss aufrufen: Fußzeile auf jeder Seite, onPage für weitere Elemente. */
  const footer = (onPage) => {
    const pages = doc.bufferedPageRange().count;
    for (let i = 0; i < pages; i++) {
      doc.switchToPage(i);
      rule(789.4);
      write(settings.company_name, LEFT, 803.6, { size: 8.5, color: SOFT, width: 300 });
      right(`Seite ${i + 1} von ${pages}`, TEXT_RIGHT, 803.6, { size: 8.5, color: SOFT });
      onPage?.();
    }
  };
  return { doc, done, write, right, rule, logo, footer };
}

export function renderInvoice(invoice, settings, { draft = false, cancelsNumber = '' } = {}) {
  const storno = invoice.kind === 'storno';
  const title = storno ? 'Storno' : 'Rechnung';
  const { doc, done, write, right, rule, logo, footer } = openDocument(`${title} ${invoice.number ?? 'Entwurf'}`, settings);

  // Kopf: Logo links, Absender rechts
  logo();
  let y = 47.9;
  write(settings.company_name, 338.3, y, { size: 11, bold: true, width: 215 });
  y += 15.4;
  const sender = [
    ...lines(settings.address),
    settings.email && `E-Mail: ${settings.email}`,
    settings.phone && `Telefon: ${settings.phone}`,
    settings.website && `Website: ${settings.website}`,
    settings.tax_number && `Steuernummer: ${settings.tax_number}`,
  ].filter(Boolean);
  for (const line of sender) y += write(line, 338.3, y, { color: SOFT, width: 217 });

  // Empfänger
  y = Math.max(168.4, y + 10);
  y += Math.max(write(invoice.customer_name, LEFT, y, { size: 12, bold: true, width: 260 }) - 2, 14.4);
  for (const line of [invoice.customer_contact && `Ansprechpartner: ${invoice.customer_contact}`, ...lines(invoice.customer_address), invoice.customer_email && `E-Mail: ${invoice.customer_email}`].filter(Boolean)) {
    y += write(line, LEFT, y, { width: 260 });
  }

  // Titel und Rechnungsdaten
  const top = Math.max(258, y + 7.5);
  write(title, LEFT, top + 31.7, { size: 30, bold: true, color: NAVY, width: 270 });
  const days = daysBetween(invoice.date, invoice.due_date);
  const meta = [
    [storno ? 'Stornonummer' : 'Rechnungsnummer', invoice.number ?? 'Entwurf'],
    [storno ? 'Datum' : 'Rechnungsdatum', formatDate(invoice.date)],
    ['Leistungsdatum', invoice.service_date || formatDate(invoice.date)],
    storno ? ['Zu Rechnung', cancelsNumber] : ['Zahlungsziel', days === 0 ? 'Sofort' : days === 1 ? '1 Tag' : `${days} Tage`],
  ];
  if (invoice.vat_mode === 'klein') meta.push(['', 'Kleinunternehmerregelung: § 19 UStG']);
  y = top;
  rule(y, META_LEFT);
  for (const [label, value] of meta) {
    const size = doc.font('bold').fontSize(10).widthOfString(value) > (label ? 140 : 235) ? 8 : 10;
    if (label) write(label, META_LEFT, y + 14.3, { color: MUTED, width: 100 });
    write(value, label ? 413 : META_LEFT, y + 14.3, { size, bold: true, align: 'right', width: TEXT_RIGHT - (label ? 413 : META_LEFT) });
    y += 20.5;
    rule(y, META_LEFT, LINE_LIGHT);
  }
  y += 22.5;

  const newPage = () => {
    doc.addPage();
    y = 48;
  };
  const paragraph = (value, options = {}) => {
    for (const line of String(value ?? '').split('\n')) {
      if (y + LEADING > BOTTOM) {
        newPage();
        y += 10;
      }
      y += write(line || ' ', LEFT, y, { color: BODY, ...options });
    }
  };
  const intro = storno ? `Hiermit wird die Rechnung ${cancelsNumber} vollständig storniert.` : invoice.intro_text;
  if (intro) {
    y += 6;
    paragraph(intro);
    y += 6;
  }

  // Positionen
  const tableHead = () => {
    doc.rect(LEFT, y, WIDTH, 26.7).fill('#f5f8fc');
    rule(y + 0.4);
    rule(y + 26.7);
    const style = { size: 8, bold: true, color: MUTED };
    write('LEISTUNG', 48, y + 15.5, style);
    right('MENGE', 322.3, y + 15.5, style);
    right('PREIS', 404.1, y + 15.5, style);
    right('SUMME', 547.3, y + 15.5, style);
    y += 26.7;
  };
  if (y + 70 > BOTTOM) newPage();
  tableHead();
  for (const item of invoice.items) {
    doc.font('regular').fontSize(10);
    const height = doc.heightOfString(item.description, { width: 205, lineGap: LEADING - doc.currentLineHeight(true) });
    if (y + height + 11 > BOTTOM) {
      newPage();
      tableHead();
    }
    const baseline = y + 16.4;
    write(item.description, 48, baseline, { width: 205 });
    write([quantity.format(item.quantity), item.unit].filter(Boolean).join(' '), 255, baseline, { width: 67.3, align: 'right' });
    right(formatEuro(item.unit_price), 404.1, baseline);
    right(formatEuro(lineTotal(item)), 547.3, baseline, { bold: true });
    y += height + 11;
    rule(y, LEFT, '#eef2f7');
  }

  // Summen
  if (y + 130 > BOTTOM) newPage();
  y += 28;
  if (invoice.vat_mode === 'vat') {
    for (const [label, value] of [['Nettobetrag', invoice.net], [`Umsatzsteuer ${quantity.format(invoice.vat_rate)} %`, invoice.vat]]) {
      write(label, 323.3, y, { color: MUTED, width: 140 });
      right(formatEuro(value), TEXT_RIGHT, y);
      y += 17;
    }
    y -= 8;
  }
  rule(y, 323.3);
  write('Gesamtbetrag', 323.3, y + 20.6, { size: 13, bold: true, width: 120 });
  right(formatEuro(invoice.gross), TEXT_RIGHT, y + 20.6, { size: 13, bold: true });
  y += 35.4;
  if (invoice.vat_mode === 'klein') {
    doc.rect(LEFT, y, WIDTH, 29.3).fill('#eef8ff');
    write('Gemäß § 19 UStG wird keine Umsatzsteuer berechnet.', 50, y + 18.6, { bold: true, color: NAVY });
    y += 29.3;
  }

  // Zahlungsinformationen
  if (!storno) {
    if (y + 115 > BOTTOM) newPage();
    y += 26;
    write('Zahlungsinformationen', LEFT, y, { size: 11, bold: true });
    y += 16.4;
    const deadline = days === 0 ? 'sofort' : `innerhalb von ${days} ${days === 1 ? 'Tag' : 'Tagen'}`;
    paragraph(`Bitte überweise den Rechnungsbetrag ${deadline} unter Angabe der Rechnungsnummer.`);
    y += 6;
    const payment = [
      settings.bank_name && `Bank: ${settings.bank_name}`,
      settings.iban && `IBAN: ${settings.iban}`,
      settings.bic && `BIC: ${settings.bic}`,
      `Verwendungszweck: ${invoice.number ?? 'Entwurf'}`,
    ].filter(Boolean);
    for (const line of payment) paragraph(line);
    if (invoice.outro_text) {
      y += 12;
      paragraph(invoice.outro_text);
    }
  }

  footer(() => {
    if (!draft) return;
    doc.save().rotate(-45, { origin: [297, 420] }).fillOpacity(0.07);
    doc.font('bold').fontSize(105).fillColor(INK).text('ENTWURF', 0, 350, { width: 595, align: 'center', lineBreak: false });
    doc.restore();
  });
  doc.end();
  return done;
}
