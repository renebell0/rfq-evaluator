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
 *
 * Refinement (manual UI test): a segment can MIX both signals in a single
 * sentence separated only by commas ("…se solicitan 1.200 kW como mínimo,
 * les ofrecemos… 1.350 kW…"). Discarding the whole segment threw the real
 * offer away with the requirement and the fallback picked the requirement.
 * Mixed segments are therefore resolved per candidate — its own comma
 * clause first, then proximity to the nearest cue (see scorePowerCandidate).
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

function powerBonusScore(segment: string): number {
  let score = 0;
  if (LABEL_CONTEXT_REGEX.test(segment)) score += 30;
  if (PRICE_CONTEXT_REGEX.test(segment)) score += 30;
  if (OFFER_CONTEXT_REGEX.test(segment)) score += 15;
  if (/[A-Z]{2,}-[A-Z0-9][A-Z0-9-]*/.test(segment)) score += 10;
  return score;
}

const REQUIREMENT_CUE_REGEX_G = new RegExp(REQUIREMENT_CONTEXT_REGEX.source, 'gi');
const OFFER_CUE_REGEX_G = new RegExp(OFFER_CONTEXT_REGEX.source, 'gi');

/**
 * The comma-delimited clause of `segment` containing the span [start, end].
 * Boundaries are searched OUTSIDE the span, so a comma inside the span
 * itself (the thousands separator in "1,200 kW") does not split the clause.
 */
function clauseAround(segment: string, start: number, end: number): string {
  const left = start > 0 ? segment.lastIndexOf(',', start - 1) : -1;
  const right = segment.indexOf(',', end);
  return segment.slice(left + 1, right >= 0 ? right : segment.length);
}

/** Distance from the span [start, end] to the nearest match of `cue`. */
function nearestCueDistance(
  segment: string,
  start: number,
  end: number,
  cue: RegExp
): number {
  let best = Number.POSITIVE_INFINITY;
  for (const match of segment.matchAll(cue)) {
    const cueStart = match.index ?? 0;
    const cueEnd = cueStart + match[0].length;
    const distance =
      cueEnd <= start ? start - cueEnd : cueStart >= end ? cueStart - end : 0;
    if (distance < best) {
      best = distance;
    }
  }
  return best;
}

/**
 * Scores one power candidate by its context segment.
 *
 * A segment with requirement signals and no offer signal discards its
 * candidates (a pure restatement of the tender). A segment with no
 * requirement signal scores by bonuses, as before. A MIXED segment
 * (requirement AND offer signals) is resolved per candidate: the
 * candidate's own comma clause decides first (offer clause keeps it,
 * requirement clause discards it); if the clause is ambiguous (both
 * signals, or neither), the nearest cue inside the segment decides, with
 * ties going to requirement (conservative: when in doubt, do not let a
 * restated requirement compete as an offer).
 */
function scorePowerCandidate(
  segment: string,
  localStart: number,
  localEnd: number
): { score: number; discarded: boolean } {
  if (!REQUIREMENT_CONTEXT_REGEX.test(segment)) {
    return { score: powerBonusScore(segment), discarded: false };
  }
  if (!OFFER_CONTEXT_REGEX.test(segment)) {
    return { score: -1000, discarded: true };
  }
  const clause = clauseAround(segment, localStart, localEnd);
  const clauseIsRequirement = REQUIREMENT_CONTEXT_REGEX.test(clause);
  const clauseIsOffer = OFFER_CONTEXT_REGEX.test(clause);
  let discarded: boolean;
  if (clauseIsRequirement !== clauseIsOffer) {
    discarded = clauseIsRequirement;
  } else {
    const requirementDistance = nearestCueDistance(
      segment,
      localStart,
      localEnd,
      REQUIREMENT_CUE_REGEX_G
    );
    const offerDistance = nearestCueDistance(
      segment,
      localStart,
      localEnd,
      OFFER_CUE_REGEX_G
    );
    discarded = offerDistance >= requirementDistance;
  }
  return discarded
    ? { score: -1000, discarded: true }
    : { score: powerBonusScore(segment), discarded: false };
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
    const localStart = match.index - segment.start;
    const { score, discarded } = scorePowerCandidate(
      segment.text,
      localStart,
      localStart + match[0].length
    );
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

/**
 * Negation cues may sit several words before the token they deny
 * ("no es un equipo ESP", "no corresponde a PRP", "not a COP unit"), so a
 * fixed-width look-behind is not enough (battery group F1).
 */
const NEGATION_CUE_REGEX =
  /\b(?:no\s+es|no\s+corresponde\s+a|no\s+se\s+trata\s+de|not)\b/gi;
/**
 * Contrast cues: the token right after them describes OTHER equipment, not
 * the offered unit ("a diferencia de las configuraciones en PRP… esta unidad
 * está dimensionada en régimen COP") (battery group F4).
 */
const CONTRAST_CUE_REGEX =
  /\b(?:a\s+diferencia\s+de|en\s+contraste\s+con|frente\s+a)\b/gi;
const ANY_REGIME_TOKEN_REGEX = /\b(?:COP|PRP|ESP|LTP)\b/i;

/** Text of the current sentence (up to `index`), for cue scoping. */
function sentencePrefixBefore(text: string, index: number): string {
  const before = text.slice(0, index);
  const boundary = Math.max(
    before.lastIndexOf('. '),
    before.lastIndexOf('.\n'),
    before.lastIndexOf(';'),
    before.lastIndexOf('\n'),
    before.lastIndexOf('!'),
    before.lastIndexOf('?')
  );
  return before.slice(boundary + 1);
}

/** Text of the current clause (after the last comma) of the sentence. */
function clausePrefixBefore(text: string, index: number): string {
  const sentence = sentencePrefixBefore(text, index);
  const comma = sentence.lastIndexOf(',');
  return comma >= 0 ? sentence.slice(comma + 1) : sentence;
}

/**
 * A regime token is backgrounded when a cue precedes it — a negation cue in
 * its sentence, or a contrast cue in its clause — and no other regime token
 * sits between the cue and this token. If another token does intervene, this
 * token is the affirmed alternative instead: "no es un equipo ESP sino COP",
 * "a diferencia de… PRP, esta unidad es COP".
 */
function isBackgroundedRegimeToken(text: string, tokenIndex: number): boolean {
  const scopes: Array<{ prefix: string; cue: RegExp }> = [
    { prefix: sentencePrefixBefore(text, tokenIndex), cue: NEGATION_CUE_REGEX },
    { prefix: clausePrefixBefore(text, tokenIndex), cue: CONTRAST_CUE_REGEX },
  ];
  for (const { prefix, cue } of scopes) {
    let cueEnd = -1;
    for (const match of prefix.matchAll(cue)) {
      cueEnd = (match.index ?? 0) + match[0].length;
    }
    if (cueEnd < 0) {
      continue;
    }
    const between = prefix.slice(cueEnd);
    if (!ANY_REGIME_TOKEN_REGEX.test(between)) {
      return true;
    }
  }
  return false;
}

function pickExplicitRegime(text: string): PowerRatingRegime | null {
  const tokens = Array.from(text.matchAll(/\b(COP|PRP|ESP|LTP)\b/gi));
  if (tokens.length === 0) {
    return null;
  }
  const affirmed = tokens.filter(
    (token) => !isBackgroundedRegimeToken(text, token.index ?? 0)
  );
  const chosen =
    affirmed.length > 0 ? affirmed[0] : tokens[tokens.length - 1];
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

/**
 * Price selection by scored candidates (battery group F2).
 *
 * Previously every prefix-format amount ("USD 8.000") was tried before any
 * suffix-format one ("130000 USD"), so a side amount in an internal note
 * beat the real offer price. Now prefix and suffix candidates compete in a
 * single pool scored by their context segment: amounts in internal notes or
 * quoted separately are discarded, amounts next to a price/offer label
 * score up, and ties resolve to the first candidate in the document.
 */
const PRICE_DISTRACTOR_REGEX =
  /\b(?:nota\s+interna|se\s+cotiz[oó]\s+aparte|cotizado\s+aparte|por\s+separado|internal\s+note|quoted\s+separately)\b/i;
const PRICE_LABEL_REGEX = /\b(?:precio|price)\b/i;

function scorePriceSegment(segment: string): { score: number; discarded: boolean } {
  if (PRICE_DISTRACTOR_REGEX.test(segment)) {
    return { score: -1000, discarded: true };
  }
  let score = 0;
  if (PRICE_LABEL_REGEX.test(segment)) score += 30;
  if (OFFER_CONTEXT_REGEX.test(segment)) score += 15;
  return { score, discarded: false };
}

function extractPriceAndCurrency(rawText: string): {
  priceAmount: number | null;
  currency: CurrencyCode | null;
} {
  interface Candidate {
    amount: number;
    currency: CurrencyCode;
    index: number;
    score: number;
    discarded: boolean;
  }
  const candidates: Candidate[] = [];
  const collect = (
    regex: RegExp,
    amountOf: (m: RegExpMatchArray) => string,
    currencyOf: (m: RegExpMatchArray) => string
  ) => {
    for (const match of rawText.matchAll(regex)) {
      const currency = mapCurrencyToken(currencyOf(match));
      const amount = parseLocalizedNumber(amountOf(match));
      if (!currency || amount === null || amount <= 0 || match.index === undefined) {
        continue;
      }
      const segment = segmentAround(rawText, match.index);
      const { score, discarded } = scorePriceSegment(segment.text);
      candidates.push({ amount, currency, index: match.index, score, discarded });
    }
  };
  collect(
    /(USD|EUR|GBP|US\$|\$|€|£)\s*(\d[\d.,]*)/gi,
    (m) => m[2],
    (m) => m[1]
  );
  collect(
    /(\d[\d.,]*)\s*(USD|EUR|GBP|euros?|d[oó]lares|\$|€|£)/gi,
    (m) => m[1],
    (m) => m[2]
  );

  if (candidates.length === 0) {
    return { priceAmount: null, currency: null };
  }
  const pool = candidates.some((c) => !c.discarded)
    ? candidates.filter((c) => !c.discarded)
    : candidates;
  pool.sort((a, b) => b.score - a.score || a.index - b.index);
  return { priceAmount: pool[0].amount, currency: pool[0].currency };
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
