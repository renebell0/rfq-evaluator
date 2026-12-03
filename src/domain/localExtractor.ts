import { parseDeliveryFromText } from './delivery.ts';
import type {
  CurrencyCode,
  ExtractedQuoteData,
  PowerRatingRegime,
  PowerUnit,
} from './types.ts';

/**
 * Parses localized numeric strings supporting both '.' and ',' thousand/decimal separators.
 * Examples: "1.200" -> 1200, "170.000" -> 170000, "185,000" -> 185000, "170.000,50" -> 170000.5.
 */
export function parseLocalizedNumber(raw: string): number | null {
  const cleaned = raw.trim().replace(/\s+/g, '');
  if (!cleaned || !/\d/.test(cleaned)) {
    return null;
  }

  const hasDot = cleaned.includes('.');
  const hasComma = cleaned.includes(',');

  let normalized = cleaned;

  if (hasDot && hasComma) {
    const lastDot = cleaned.lastIndexOf('.');
    const lastComma = cleaned.lastIndexOf(',');
    if (lastComma > lastDot) {
      normalized = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      normalized = cleaned.replace(/,/g, '');
    }
  } else if (hasDot) {
    const parts = cleaned.split('.');
    if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3)) {
      normalized = cleaned.replace(/\./g, '');
    }
  } else if (hasComma) {
    const parts = cleaned.split(',');
    if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3)) {
      normalized = cleaned.replace(/,/g, '');
    } else {
      normalized = cleaned.replace(',', '.');
    }
  }

  const value = Number(normalized);
  return Number.isFinite(value) ? value : null;
}

function stripEmailSubjectLines(rawText: string): string {
  return rawText
    .split(/\r?\n/)
    .filter((line) => !/^\s*(?:subject|asunto)\s*:/i.test(line))
    .join('\n');
}

/**
 * Power/regime selection by scored candidates (fix I-2).
 *
 * Previously the parser took the FIRST power and the FIRST regime token in
 * the document, so a quote that opens by citing the tender requirement
 * ("se solicita 1.200 kW COP") or a negation ("no es PRP, es COP") was
 * extracted wrong. Now every candidate is scored by its context segment:
 * offer/label/price context scores up, requirement context discards, and
 * ties resolve to the first candidate (previous behaviour, no regressions
 * on well-behaved texts). The regime is read from the winning power's
 * segment first, so power and regime are chosen together.
 */
const REQUIREMENT_CONTEXT_REGEX =
  /\b(?:se\s+solicita|licitaci[oó]n|requisito|m[ií]nimo|al\s+menos|su\s+rfq|se\s+requiere|required|minimum\s+requirement)\b/i;
const OFFER_CONTEXT_REGEX =
  /\b(?:ofrecemos|oferta|cotizamos|cotizaci[oó]n|nuestro|nuestra|proponemos|suministramos|we\s+offer|we\s+can\s+supply|rated\s+at)\b/i;
const LABEL_CONTEXT_REGEX =
  /(?:potencia|power|output|equipo|modelo|model|grupo\s+electr[oó]geno)\s*(?:nominal\s*)?:/i;
const PRICE_CONTEXT_REGEX =
  /(?:\bUSD\b|\bEUR\b|\bGBP\b|€|\$|£|\bprecio\b|\bprice\b)/i;

interface TextSegment {
  start: number;
  end: number;
  text: string;
}

function segmentAround(text: string, index: number): TextSegment {
  let start = 0;
  let end = text.length;
  const before = text.slice(0, index);
  for (const sep of ['\n', ';']) {
    const pos = before.lastIndexOf(sep);
    if (pos >= 0) start = Math.max(start, pos + 1);
  }
  const dotSpace = before.lastIndexOf('. ');
  if (dotSpace >= 0) start = Math.max(start, dotSpace + 2);

  const after = text.slice(index);
  for (const sep of ['\n', ';']) {
    const pos = after.indexOf(sep);
    if (pos >= 0) end = Math.min(end, index + pos);
  }
  const dotSpaceAfter = after.indexOf('. ');
  if (dotSpaceAfter >= 0) end = Math.min(end, index + dotSpaceAfter);

  return { start, end, text: text.slice(start, end) };
}

function paragraphAround(text: string, index: number): string {
  const blocks = text.split(/\n\s*\n/);
  let offset = 0;
  for (const block of blocks) {
    if (index >= offset && index <= offset + block.length) {
      return block;
    }
    offset += block.length + 1;
  }
  return text;
}

function scorePowerSegment(segment: string): { score: number; discarded: boolean } {
  if (REQUIREMENT_CONTEXT_REGEX.test(segment)) {
    return { score: -1000, discarded: true };
  }
  let score = 0;
  if (LABEL_CONTEXT_REGEX.test(segment)) score += 30;
  if (PRICE_CONTEXT_REGEX.test(segment)) score += 30;
  if (OFFER_CONTEXT_REGEX.test(segment)) score += 15;
  if (/[A-Z]{2,}-[A-Z0-9][A-Z0-9-]*/.test(segment)) score += 10;
  return { score, discarded: false };
}

interface PowerSelection {
  powerValue: number;
  powerUnit: PowerUnit;
  segmentText: string;
  paragraphText: string;
  sourceText: string;
}

function selectPower(rawText: string): PowerSelection | null {
  const bodyText = stripEmailSubjectLines(rawText);
  const regex = /(\d[\d.,]*)\s*(kVA|kW)\b/gi;
  const bodyMatches = Array.from(bodyText.matchAll(regex));
  const useBody = bodyMatches.length > 0;
  const sourceText = useBody ? bodyText : rawText;
  const matches = useBody ? bodyMatches : Array.from(rawText.matchAll(regex));

  interface Candidate extends PowerSelection {
    index: number;
    score: number;
    discarded: boolean;
  }
  const candidates: Candidate[] = [];
  for (const match of matches) {
    const value = parseLocalizedNumber(match[1]);
    if (value === null || value <= 0 || match.index === undefined) {
      continue;
    }
    const segment = segmentAround(sourceText, match.index);
    const { score, discarded } = scorePowerSegment(segment.text);
    const unitRaw = match[2].toLowerCase();
    candidates.push({
      powerValue: value,
      powerUnit: unitRaw === 'kva' ? 'kVA' : 'kW',
      segmentText: segment.text,
      paragraphText: paragraphAround(sourceText, match.index),
      sourceText,
      index: match.index,
      score,
      discarded,
    });
  }
  if (candidates.length === 0) {
    return null;
  }

  const pool = candidates.some((c) => !c.discarded)
    ? candidates.filter((c) => !c.discarded)
    : candidates;
  pool.sort((a, b) => b.score - a.score || a.index - b.index);
  return pool[0];
}

function pickExplicitRegime(text: string): PowerRatingRegime | null {
  const tokens = Array.from(text.matchAll(/\b(COP|PRP|ESP|LTP)\b/gi));
  if (tokens.length === 0) {
    return null;
  }
  const nonNegated = tokens.filter((token) => {
    const idx = token.index ?? 0;
    const before = text.slice(Math.max(0, idx - 26), idx).trimEnd();
    return !/\b(?:no\s+es|no\s+corresponde\s+a|not)$/i.test(before);
  });
  const chosen =
    nonNegated.length > 0 ? nonNegated[0] : tokens[tokens.length - 1];
  return (chosen[1].toUpperCase() as PowerRatingRegime) ?? null;
}

function extractRatingRegime(
  selection: PowerSelection | null,
  rawText: string
): PowerRatingRegime {
  if (selection) {
    // Regime is chosen together with the winning power: its segment first,
    // then its paragraph, before looking at the whole document.
    for (const scope of [selection.segmentText, selection.paragraphText]) {
      const regime = pickExplicitRegime(scope);
      if (regime) {
        return regime;
      }
    }
  }

  const documentText = selection?.sourceText ?? stripEmailSubjectLines(rawText);
  if (/\b(?:continuous\s+operating\s+power|potencia\s+continua|r[ée]gimen\s+continuo)\b/i.test(documentText)) {
    return 'COP';
  }
  if (/\b(?:prime\s+(?:running\s+)?power|potencia\s+prime|r[ée]gimen\s+prime)\b/i.test(documentText)) {
    return 'PRP';
  }
  if (/\b(?:emergency\s+standby\s+power|standby\s+power|potencia\s+standby|emergencia)\b/i.test(documentText)) {
    return 'ESP';
  }
  if (/\b(?:limited\s+time\s+(?:running\s+)?power)\b/i.test(documentText)) {
    return 'LTP';
  }

  // Last resort: first explicit token in the document (previous behaviour).
  const regime = pickExplicitRegime(documentText);
  if (regime) {
    return regime;
  }

  return 'UNKNOWN';
}

function mapCurrencyToken(token: string): CurrencyCode | null {
  const normalized = token.trim().toUpperCase();
  if (normalized === 'USD' || normalized === 'US$' || normalized === '$' || normalized.startsWith('DÓLAR') || normalized.startsWith('DOLAR')) {
    return 'USD';
  }
  if (normalized === 'EUR' || normalized === '€' || normalized.startsWith('EURO')) {
    return 'EUR';
  }
  if (normalized === 'GBP' || normalized === '£') {
    return 'GBP';
  }
  return null;
}

function extractPriceAndCurrency(rawText: string): {
  priceAmount: number | null;
  currency: CurrencyCode | null;
} {
  const prefixRegex = /(USD|EUR|GBP|US\$|\$|€|£)\s*(\d[\d.,]*)/gi;
  const suffixRegex = /(\d[\d.,]*)\s*(USD|EUR|GBP|euros?|d[oó]lares|\$|€|£)/gi;

  for (const match of rawText.matchAll(prefixRegex)) {
    const currency = mapCurrencyToken(match[1]);
    const amount = parseLocalizedNumber(match[2]);
    if (currency && amount !== null && amount > 0) {
      return { priceAmount: amount, currency };
    }
  }

  for (const match of rawText.matchAll(suffixRegex)) {
    const amount = parseLocalizedNumber(match[1]);
    const currency = mapCurrencyToken(match[2]);
    if (currency && amount !== null && amount > 0) {
      return { priceAmount: amount, currency };
    }
  }

  return { priceAmount: null, currency: null };
}

function extractWarrantyMonths(rawText: string): number | null {
  if (/\b(?:sin\s+garant[ií]a|no\s+incluye\s+garant[ií]a|no\s+warranty|garant[ií]a\s+no\s+incluida|warranty\s+not\s+included)\b/i.test(rawText)) {
    return null;
  }

  const labelFirst = rawText.match(
    /(?:garant[ií]a|warranty)[^\n\r.;]{0,40}?(\d+)\s*(meses|months|mes|month|a[ñn]os|years|a[ñn]o|year)\b/i
  );
  const unitFirst = rawText.match(
    /\b(\d+)\s*(meses|months|mes|month|a[ñn]os|years|a[ñn]o|year)\s*(?:de\s+)?(?:garant[ií]a|warranty)/i
  );

  const match = labelFirst ?? unitFirst;
  if (!match) {
    return null;
  }

  const value = Number.parseInt(match[1], 10);
  if (!Number.isFinite(value) || value <= 0) {
    return null;
  }

  const unit = match[2].toLowerCase();
  if (unit.startsWith('año') || unit.startsWith('ano') || unit.startsWith('year')) {
    return value * 12;
  }
  return value;
}

function extractDeliveryWeeks(rawText: string): number | null {
  // Shared deterministic logic (src/domain/delivery.ts): the same module the
  // AI edge function uses to cross-check the model's raw delivery claim.
  return parseDeliveryFromText(rawText)?.weeks ?? null;
}

function extractLabeledField(rawText: string, pattern: RegExp): string | null {
  const match = rawText.match(pattern);
  if (!match || !match[1]) {
    return null;
  }
  const value = match[1].trim().replace(/[.;,]+$/, '').trim();
  return value.length > 0 ? value : null;
}

function extractSourceExcerpt(rawText: string): string {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return '';
  }

  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  const nonHeaderLines = lines.filter(
    (line) => !/^\s*(?:from|de|to|para|subject|asunto|cc)\s*:/i.test(line)
  );
  const relevantLine =
    nonHeaderLines.find((line) =>
      /(\d[\d.,]*\s*(?:kVA|kW)\b)|(?:\b(?:USD|EUR|GBP)\b|€|\$|£)/i.test(line)
    ) ??
    lines.find((line) =>
      /(\d[\d.,]*\s*(?:kVA|kW)\b)|(?:\b(?:USD|EUR|GBP)\b|€|\$|£)/i.test(line)
    );

  const candidate = relevantLine ?? lines[0] ?? trimmed;
  if (candidate.length <= 220) {
    return candidate;
  }
  return candidate.slice(0, 220);
}

/**
 * Deterministic local parser for supplier quotes without AI dependencies.
 */
export function extractQuoteLocally(rawText: string): ExtractedQuoteData {
  const powerSelection = selectPower(rawText);
  const powerValue = powerSelection?.powerValue ?? null;
  const powerUnit = powerSelection?.powerUnit ?? null;
  const ratingRegime = extractRatingRegime(powerSelection, rawText);
  const { priceAmount, currency } = extractPriceAndCurrency(rawText);
  const warrantyMonths = extractWarrantyMonths(rawText);
  const deliveryWeeks = extractDeliveryWeeks(rawText);

  const labeledSupplier = extractLabeledField(
    rawText,
    /(?:proveedor|supplier|empresa|vendor|emisor|raz[oó]n\s+social)\s*:\s*([^\n\r]+)/i
  );
  const emailFromSupplier = extractLabeledField(
    rawText,
    /(?:^|\n)\s*(?:from|de)\s*:\s*([^\n\r<]+?)(?:\s*<[^>]+>)?\s*(?:\n|$)/i
  );
  const supplierName = labeledSupplier ?? emailFromSupplier;
  const quoteCode = extractLabeledField(
    rawText,
    /(?:cotizaci[oó]n|oferta|quote(?:\s+(?:no|code|ref|#))?|ref(?:erencia)?|c[oó]digo)\s*[:#]?\s*([A-Z0-9][A-Z0-9\-_/]{2,})/i
  );
  const modelName = extractLabeledField(
    rawText,
    /(?:modelo|model|equipo|grupo\s+electr[oó]geno)\s*:\s*([^\n\r;]+)/i
  );

  return {
    supplierName,
    quoteCode,
    modelName,
    powerValue,
    powerUnit,
    ratingRegime,
    priceAmount,
    currency,
    warrantyMonths,
    deliveryWeeks,
    sourceExcerpt: extractSourceExcerpt(rawText),
  };
}
