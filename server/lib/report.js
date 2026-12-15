// Übersicht der Buchungen eines Zeitraums als PDF.
import { formatDate, formatEuro } from './invoice.js';
import { BOTTOM, INK, LEADING, LEFT, MUTED, NAVY, openDocument, RIGHT, SOFT, WIDTH } from './pdf.js';

const TEXT_LEFT = 122;
const TEXT_WIDTH = 320;
const sum = (list) => list.reduce((s, e) => s + e.amount, 0);

/** type: 'all', 'in' oder 'out'. entries sind nach Datum sortiert. */
export function renderReport({ from, to, type, entries }, settings) {
  const title = { all: 'Übersicht', in: 'Einnahmen', out: 'Ausgaben' }[type];
  const period = `${formatDate(from)} bis ${formatDate(to)}`;
  const { doc, done, write, right, rule, logo, footer } = openDocument(`${title} ${period}`, settings);
  const income = entries.filter((e) => e.type === 'in');
  const costs = entries.filter((e) => e.type === 'out');

  logo();
  write(title, LEFT, 165, { size: 30, bold: true, color: NAVY });
  write(period, LEFT, 187, { size: 12, color: SOFT });
  let y = 212;

  // Summen auf einen Blick
  const boxes = type === 'all'
    ? [['Einnahmen', sum(income)], ['Ausgaben', sum(costs)], ['Ergebnis', sum(income) - sum(costs)]]
    : [[title, sum(entries)]];
  const gap = 12;
  const boxWidth = (WIDTH - 2 * gap) / 3;
  boxes.forEach(([label, value], i) => {
    const x = LEFT + i * (boxWidth + gap);
    doc.rect(x, y, boxWidth, 52).fill('#f5f8fc');
    write(label, x + 12, y + 19, { size: 9, color: MUTED, width: boxWidth - 24 });
    write(formatEuro(value), x + 12, y + 39, { size: 15, bold: true, color: value < 0 ? '#b91c1c' : INK, width: boxWidth - 24 });
  });
  y += 52;

  const newPage = () => {
    doc.addPage();
    y = 48;
  };
  const section = (name, list, totalLabel) => {
    const head = () => {
      doc.rect(LEFT, y, WIDTH, 24).fill('#f5f8fc');
      rule(y);
      rule(y + 24);
      const style = { size: 8, bold: true, color: MUTED };
      write('DATUM', 48, y + 15, style);
      write('BESCHREIBUNG', TEXT_LEFT, y + 15, style);
      right('BETRAG', RIGHT - 6, y + 15, style);
      y += 24;
    };
    if (y + 120 > BOTTOM) newPage();
    y += 32;
    write(name, LEFT, y, { size: 13, bold: true });
    y += 11;
    head();
    for (const e of list) {
      doc.font('regular').fontSize(10);
      const height = doc.heightOfString(e.description, { width: TEXT_WIDTH, lineGap: LEADING - doc.currentLineHeight(true) });
      if (y + height + 9 > BOTTOM) {
        newPage();
        head();
      }
      write(formatDate(e.date), 48, y + 15);
      write(e.description, TEXT_LEFT, y + 15, { width: TEXT_WIDTH });
      right(formatEuro(e.amount), RIGHT - 6, y + 15);
      y += height + 9;
      rule(y, LEFT, '#eef2f7');
    }
    if (!list.length) {
      write('Keine Buchungen in diesem Zeitraum.', 48, y + 17, { color: MUTED });
      y += 25;
    }
    if (y + 26 > BOTTOM) newPage();
    write(totalLabel, 48, y + 19, { size: 11, bold: true });
    right(formatEuro(sum(list)), RIGHT - 6, y + 19, { size: 11, bold: true });
    y += 26;
  };
  if (type !== 'in') section('Ausgaben', costs, 'Ausgaben gesamt');
  if (type !== 'out') section('Einnahmen', income, 'Einnahmen gesamt');

  footer();
  doc.end();
  return done;
}
