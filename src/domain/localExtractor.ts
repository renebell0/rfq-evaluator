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

function extractPower(rawText: string): {
  powerValue: number | null;
  powerUnit: PowerUnit | null;
} {
  const bodyText = stripEmailSubjectLines(rawText);
  const regex = /(\d[\d.,]*)\s*(kVA|kW)\b/gi;
  const bodyMatches = Array.from(bodyText.matchAll(regex));
  const matches =
    bodyMatches.length > 0 ? bodyMatches : Array.from(rawText.matchAll(regex));
  if (matches.length === 0) {
    return { powerValue: null, powerUnit: null };
  }

  for (const match of matches) {
    const value = parseLocalizedNumber(match[1]);
    if (value !== null && value > 0) {
      const unitRaw = match[2].toLowerCase();
      const powerUnit: PowerUnit = unitRaw === 'kva' ? 'kVA' : 'kW';
      return { powerValue: value, powerUnit };
    }
  }

  return { powerValue: null, powerUnit: null };
}

function extractRatingRegime(rawText: string): PowerRatingRegime {
  const explicitMatch = rawText.match(/\b(COP|PRP|ESP|LTP)\b/i);
  if (explicitMatch) {
    return explicitMatch[1].toUpperCase() as PowerRatingRegime;
  }

  if (/\b(?:continuous\s+operating\s+power|potencia\s+continua|r[ée]gimen\s+continuo)\b/i.test(rawText)) {
    return 'COP';
  }
  if (/\b(?:prime\s+(?:running\s+)?power|potencia\s+prime|r[ée]gimen\s+prime)\b/i.test(rawText)) {
    return 'PRP';
  }
  if (/\b(?:emergency\s+standby\s+power|standby\s+power|potencia\s+standby|emergencia)\b/i.test(rawText)) {
    return 'ESP';
  }
  if (/\b(?:limited\s+time\s+(?:running\s+)?power)\b/i.test(rawText)) {
    return 'LTP';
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
  const match = rawText.match(
    /(?:entrega|plazo(?:\s+de\s+entrega)?|delivery|lead\s+time)[^\n\r.;]{0,40}?(\d+)\s*(semanas|weeks|semana|week|d[ií]as|days|meses|months)\b/i
  );
  if (!match) {
    return null;
  }

  const value = Number.parseInt(match[1], 10);
  if (!Number.isFinite(value) || value <= 0) {
    return null;
  }

  const unit = match[2].toLowerCase();
  if (unit.startsWith('día') || unit.startsWith('dia') || unit.startsWith('day')) {
    return Math.ceil(value / 7);
  }
  if (unit.startsWith('mes') || unit.startsWith('month')) {
    return value * 4;
  }
  return value;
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
  const { powerValue, powerUnit } = extractPower(rawText);
  const ratingRegime = extractRatingRegime(rawText);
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
