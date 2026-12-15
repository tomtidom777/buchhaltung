// Deutet den erkannten Text. Alles sind Vorschläge, die im Formular geprüft werden.
const MONTHS = ['jan', 'feb', 'mär', 'apr', 'mai', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dez'];
const MONEY = /(?<![\d.,])(-?\s?)(\d{1,3}(?:[. ]\d{3})+|\d{1,6})\s?[.,]\s?(\d{2})(?![\d%]|[.,]\d|\s?%)/g;

const toCents = (whole, cents) => Number(whole.replace(/\D/g, '')) * 100 + Number(cents);
const moneyIn = (text) => [...text.matchAll(MONEY)].filter((m) => !m[1].includes('-')).map((m) => toCents(m[2], m[3])).filter((c) => c > 0);

const TOTAL = /zu zahlen|zahl(ungs)?betrag|gesamt ?betra|rechnungs ?betra|end ?betrag|end ?summe|gesamt ?summe|gesamtpreis|\btotal|amount due/i;
const SUM = /gesamt|summe|betrag|brutto|\bsum\b|kartenzahlung|girocard|ec-?ca|ec-?karte/i;
const CASH = /r(ü|u|ue)ckgeld|wechselgeld|geg(eben|\.)|erhalten/i;
const CARD = /\bec\b|ec-|karte|card|visa|master/i;
const NOT_TOTAL = /zwischen|sub ?total|netto|rabatt|gespart|punkte/i;
const TAX = /mwst|\bust\b|steuer|\btax\b|\bvat\b/i;

/**
 * Jeder Betrag sammelt Punkte: für ein Wort wie „Gesamtbetrag“ in seiner Zeile, für jedes weitere
 * Vorkommen und wenn die Rechnung aufgeht (gegeben − Rückgeld, netto + Steuer).
 */
export function findAmount(passes) {
  const scores = new Map();
  const add = (value, points) => scores.set(value, (scores.get(value) ?? 0) + points);
  for (const lines of passes) {
    const cash = [];
    lines.forEach(({ text }, i) => {
      const amounts = moneyIn(text.replace(/\d{1,2}\s?\.\s?\d{1,2}\s?\.\s?\d{2,4}|\d{1,2}:\d{2}(:\d{2})?/g, ' '));
      // „19,05  2,67  121,72“: vorne eine Ziffer zu viel gelesen, netto + Steuer zeigt den echten Betrag
      if (amounts.length === 3 && amounts[2] !== amounts[0] + amounts[1] && String(amounts[2]).endsWith(String(amounts[0] + amounts[1]))) amounts[2] = amounts[0] + amounts[1];
      if (CASH.test(text) && !CARD.test(text)) return cash.push(...amounts);
      for (const value of amounts) add(value, 0.5);
      for (const a of amounts) for (const b of amounts) if (a > b && amounts.includes(a + b)) add(a + b, 2);
      if (NOT_TOTAL.test(text)) return;
      const total = TOTAL.test(text);
      if (!total && (!SUM.test(text) || (TAX.test(text) && !/inkl|incl/i.test(text)))) return;
      if (amounts.length) add(Math.max(...amounts), total ? 3 : 1.5);
      else if (lines[i + 1] && !NOT_TOTAL.test(lines[i + 1].text) && !CASH.test(lines[i + 1].text) && !TAX.test(lines[i + 1].text)) {
        // Betrag steht auf manchen Belegen erst in der Zeile darunter
        const next = moneyIn(lines[i + 1].text);
        if (next.length) add(Math.max(...next), total ? 2 : 1);
      }
    });
    if (cash.length === 2 && scores.has(Math.abs(cash[0] - cash[1]))) add(Math.abs(cash[0] - cash[1]), 2);
  }
  return [...scores].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? null;
}

const iso = (y, m, rawDay) => {
  // Eine durchgestrichene Null wird oft als 8 oder 9 gelesen: „93.12.“ kann nur „03.12.“ sein
  const d = String(rawDay).replace(/^[89](?=\d$)/, '0');
  const year = Number(y) < 100 ? 2000 + Number(y) : Number(y);
  const date = new Date(Date.UTC(year, m - 1, d));
  if (date.getUTCMonth() !== m - 1 || date.getUTCDate() !== Number(d) || year < 2010 || date.getTime() > Date.now() + 2 * 86400000) return null;
  return date.toISOString().slice(0, 10);
};

export function datesIn(text) {
  const found = [];
  for (const m of text.matchAll(/(?<!\d)(\d{1,2})\s?[./-]\s?(\d{1,2})\s?[./-]\s?(\d{4}|\d{2})(?!\d)/g)) found.push(iso(m[3], Number(m[2]), m[1]));
  for (const m of text.matchAll(/(?<!\d)(20\d{2})-(\d{2})-(\d{2})(?!\d)/g)) found.push(iso(m[1], Number(m[2]), m[3]));
  for (const m of text.matchAll(/(?<!\d)(\d{1,2})\.?\s?([A-Za-zäÄ]{3,9})\.?\s(20\d{2})/g)) {
    const month = MONTHS.indexOf(m[2].toLowerCase().replace('mrz', 'mär').replace('mar', 'mär').slice(0, 3));
    if (month >= 0) found.push(iso(m[3], month + 1, m[1]));
  }
  return found.filter(Boolean);
}

export function findDate(lines) {
  const labelled = lines.filter((l) => /datum|\bdate\b/i.test(l.text) && !/liefer|leistung|f(ä|a)llig|bestell/i.test(l.text));
  for (const l of labelled) {
    const [date] = datesIn(l.text);
    if (date) return date;
  }
  for (const l of lines) {
    if (/f(ä|a)llig|g(ü|u)ltig/i.test(l.text)) continue;
    const [date] = datesIn(l.text);
    if (date) return date;
  }
  return null;
}

const normalize = (s) => s.toLowerCase().replace(/[^a-z0-9äöüß]/g, '');
const NOT_A_NAME = /rechnung|beleg|quittung|bon\b|kopie|kunde|tisch|datum|uhr|seite|str\.|stra(ß|ss)e|\bweg\b|platz\b|allee|\btel|fax|www|http|@|steuer|ust|mwst|iban|willkommen|vielen dank|artikel|menge|preis|eur\b|€|\b\d{5}\b|an:|herr|frau/i;
const COMPANY = /gmbh|\bug\b|\bkg\b|\bag\b|\bohg\b|\bgbr\b|e\.\s?k|inh\.|restaurant|ristorante|caf(é|e)|bistro|pizzeria|imbiss|b(ä|a)cker|hotel|markt|apotheke|tankstelle/i;

/** Firmenname: bevorzugt eine Zeile mit Rechtsform oder Branche, sonst die oberste sinnvolle Zeile. */
export function findMerchant(lines, ownWords = []) {
  const own = ownWords.map(normalize).filter((w) => w.length > 3);
  const names = lines.slice(0, 14)
    .flatMap((l, row) => l.blocks.map((b) => ({ row, text: b.text.split(/\s[·|•*]\s/)[0].replace(/^[^A-Za-zÄÖÜäöü0-9]+|[^A-Za-zÄÖÜäöüß0-9.)]+$/g, '').trim() })))
    .filter(({ text }) => {
      const letters = text.replace(/[^A-Za-zÄÖÜäöüß]/g, '').length;
      return letters >= 3 && letters >= text.replace(/\s/g, '').length * 0.6 && text.length <= 60
        && !own.some((w) => normalize(text).includes(w));
    });
  const pick = names.find((n) => n.row < 10 && COMPANY.test(n.text) && !/rechnung|beleg/i.test(n.text)) ?? names.find((n) => n.row < 8 && !NOT_A_NAME.test(n.text));
  return pick?.text ?? '';
}

const after = (lines, label) => {
  for (const l of lines) {
    const m = l.text.match(label);
    if (m) return l.text.slice(m.index + m[0].length).replace(/^[\s:#]+/, '').trim();
  }
  return '';
};

/** Der häufigste Wert aus mehreren Lesedurchgängen, bei Gleichstand der erste. */
function mostCommon(values) {
  const counts = new Map();
  for (const v of values) if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

// Gilt, solange in den Einstellungen noch kein Absender steht.
const DEFAULT_OWN_NAME = 'krause.productions';

/** Vorschlag für eine Buchung aus einem beliebigen Beleg. */
export function suggestEntry(passes, settings, invoices) {
  const text = passes.flat().map((l) => l.text).join('\n');
  const ownName = settings.company_name || DEFAULT_OWN_NAME;
  const ownIban = settings.iban.replace(/\s/g, '');
  const parsed = parseInvoice(passes);
  // Steht der eigene Name beim Absender, ist es eine eigene Rechnung. Beim Empfänger ist es ein Einkauf.
  const isSender = Boolean(parsed.number) && normalize(parsed.sender?.company_name ?? '') === normalize(ownName);
  // Kurze Nummern wie „12“ stehen zufällig auf vielen Belegen. Ohne eigenen Absender zählt nur eine lange, vollständige Nummer.
  const mentioned = invoices.find((i) => i.number.length >= 8 && text.split(/[\s,;()]+/).includes(i.number));
  const isOwn = isSender || Boolean(ownIban && text.replace(/\s/g, '').includes(ownIban));
  const invoice = isOwn ? invoices.find((i) => i.number === parsed.number) ?? mentioned : mentioned;
  if (isOwn || invoice) {
    return {
      type: 'in', date: null, amount: parsed.gross, invoice_id: invoice?.id ?? null, own_invoice: Boolean(parsed.number),
      description: ['Rechnung', [parsed.number, parsed.customer_name].filter(Boolean).join(', ')].filter(Boolean).join(' '),
    };
  }
  const ownWords = [ownName, ...settings.address.split('\n')];
  return {
    type: 'out',
    date: mostCommon(passes.map(findDate)),
    amount: findAmount(passes),
    description: mostCommon(passes.map((lines) => findMerchant(lines, ownWords))) ?? '',
    invoice_id: null,
    own_invoice: false,
  };
}

/** Liest eine selbst geschriebene Rechnung aus, abgestimmt auf die Vorlage von Zeche24. */
export function parseInvoice(passes) {
  const [lines] = passes;
  const number = after(lines, /Rechnungs(nummer|-?\s?Nr\.?)|Rechnung\s+Nr\.?/i).match(/[A-Za-z0-9][\w./-]*\d[\w./-]*/)?.[0] ?? '';
  const date = datesIn(after(lines, /Rechnungsdatum/i))[0] ?? findDate(lines);
  const service = after(lines, /Leistungs(datum|zeitraum)/i).split('  ')[0].slice(0, 60);
  const days = Number(after(lines, /Zahlungsziel/i).match(/^\d+/)?.[0] ?? all(lines).match(/innerhalb von (\d+) Tag/i)?.[1] ?? NaN);
  const result = {
    number, date, service_date: service, payment_days: Number.isNaN(days) ? null : days, gross: findAmount(passes),
    klein: /§\s?19\s?(abs\.?\s?1\s?)?UStG/i.test(all(lines)),
    customer_name: '', customer_contact: '', customer_address: '', customer_email: '', description: '', sender: null,
  };

  const header = lines.findIndex((l) => /^(LEISTUNG|BESCHREIBUNG|POSITION|ARTIKEL)/i.test(l.text) && /MENGE|PREIS|SUMME|BETRAG/i.test(l.text));
  if (header >= 0) result.description = lines[header + 1]?.blocks[0]?.text.slice(0, 300) ?? '';

  // Oberhalb der Rechnungsdaten stehen links der Kunde und rechts der Absender.
  const meta = lines.findIndex((l) => /Rechnungs(nummer|datum)/i.test(l.text));
  const head = lines.slice(0, Math.max(meta, 0)).flatMap((l) => l.blocks).filter((b) => !/^Rechnung$/i.test(b.text));
  const middle = 250;
  const left = head.filter((b) => b.x < middle).map((b) => b.text);
  const rightSide = head.filter((b) => b.x >= middle).map((b) => b.text);
  const contact = (list, label) => list.find((t) => label.test(t))?.replace(label, '').trim() ?? '';
  if (left.length) {
    result.customer_name = left[0].slice(0, 200);
    result.customer_contact = contact(left, /^Ansprechpartner(in)?:?\s*/i).slice(0, 200);
    result.customer_email = contact(left, /^E-?Mail:?\s*/i);
    result.customer_address = left.slice(1).filter((t) => !/^(E-?Mail|Telefon|Ansprechpartner(in)?)\b/i.test(t)).join('\n').slice(0, 500);
  }
  if (rightSide.length) {
    result.sender = {
      company_name: rightSide[0],
      address: rightSide.slice(1).filter((t) => !/^(E-?Mail|Tel|Telefon|Website|Webseite|Steuernummer|USt)\b/i.test(t)).join('\n'),
      email: contact(rightSide, /^E-?Mail:?\s*/i),
      phone: contact(rightSide, /^Tel(efon)?\.?:?\s*/i),
      website: contact(rightSide, /^We(bsite|bseite):?\s*/i),
      tax_number: contact(rightSide, /^(Steuernummer|USt-?IdNr\.?):?\s*/i),
      bank_name: after(lines, /^Bank:/i),
      iban: after(lines, /^IBAN:?/i).match(/^[A-Z]{2}\d{2}[\d ]+/)?.[0].trim() ?? '',
      bic: after(lines, /^BIC:?/i),
    };
  }
  return result;
}

const all = (lines) => lines.map((l) => l.text).join('\n');
