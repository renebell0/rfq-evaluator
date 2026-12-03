import type { ExtractedQuoteData } from './types.ts';

/**
 * Normalizes quote text into a canonical representation for deterministic deduplication:
 * - Unicode NFC normalization
 * - Lowercasing
 * - Punctuation noise removal (preserving letters, digits, whitespace, and currency symbols)
 * - Whitespace collapsing and trimming
 */
export function normalizeQuoteText(rawText: string): string {
  return rawText
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s€$£]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Computes a deterministic SHA-256 hex digest of the canonically normalized quote text
 * using the standard Web Crypto API.
 */
export async function computeCanonicalHash(rawText: string): Promise<string> {
  const canonical = normalizeQuoteText(rawText);
  const bytes = new TextEncoder().encode(canonical);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  const hashArray = Array.from(new Uint8Array(digest));
  return hashArray.map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Canonical supplier-name normalization for the fields fingerprint:
 * same spirit as normalizeQuoteText (NFC, lowercase, punctuation noise
 * removal, whitespace collapsing) but applied to a single name.
 */
export function normalizeSupplierName(name: string | null): string {
  if (!name) {
    return '';
  }
  return name
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Secondary fingerprint over the EXTRACTED FIELDS of a quote (finding I-3).
 *
 * The canonical text hash only catches byte-identical re-sends: the same
 * quote forwarded with one extra line (forward header, added signature,
 * a greeting) produces a different text hash and used to enter as a new
 * quote. A forwarded quote, however, extracts to exactly the same fields,
 * so this fingerprint is built from the extracted data instead of the text:
 *
 *   supplier (normalized) + power value/unit + rating regime + price +
 *   currency + delivery weeks + warranty months
 *
 * Design choices, validated against the 1,100-case adversarial battery:
 * - Delivery and warranty ARE part of the fingerprint: in every real
 *   forward pair (12/12) the extraction is identical in all fields, and
 *   leaving them out made genuinely different offers collide (41 pairs
 *   shared supplier+power+regime+price+currency with different terms).
 *   Two offers that differ in delivery or warranty are commercially
 *   different offers and must never collapse into one.
 * - Returns null when the commercial core (power or price) is missing:
 *   without it there is not enough identity to call anything a duplicate.
 *
 * A matching fields fingerprint is necessary but NOT sufficient on its own:
 * two genuinely different offers can share every extracted number (the
 * battery contains such a pair: same contact name, same kW/price/terms,
 * different companies and wording). Callers must ALSO require
 * textsAreNearDuplicates() so only true re-sends (same body, extra lines)
 * are excluded.
 */
export function computeFieldsFingerprint(
  extracted: ExtractedQuoteData
): string | null {
  if (
    extracted.powerValue === null ||
    extracted.powerUnit === null ||
    extracted.priceAmount === null ||
    extracted.currency === null
  ) {
    return null;
  }

  return [
    'fields-v1',
    normalizeSupplierName(extracted.supplierName),
    String(extracted.powerValue),
    extracted.powerUnit,
    extracted.ratingRegime,
    String(extracted.priceAmount),
    extracted.currency,
    extracted.deliveryWeeks === null ? '-' : String(extracted.deliveryWeeks),
    extracted.warrantyMonths === null ? '-' : String(extracted.warrantyMonths),
  ].join('|');
}

/**
 * Minimum token containment for two texts to be considered the same body
 * of text (one is the other plus added lines). Forwarded quotes in the
 * adversarial battery score 1.000; unrelated quotes sharing every
 * extracted field score ~0.14, so 0.85 leaves a wide margin on both sides.
 */
export const NEAR_DUPLICATE_CONTAINMENT_THRESHOLD = 0.85;

/**
 * Multiset token containment of the shorter text inside the longer one,
 * over canonically normalized text: 1 means every token of the shorter
 * text appears in the longer one (a re-send with extra lines), while
 * independently written texts stay far below 1 even with shared jargon.
 */
export function textContainment(rawA: string, rawB: string): number {
  const tokensA = normalizeQuoteText(rawA).split(' ').filter(Boolean);
  const tokensB = normalizeQuoteText(rawB).split(' ').filter(Boolean);
  if (tokensA.length === 0 || tokensB.length === 0) {
    return 0;
  }
  const bag = new Map<string, number>();
  for (const token of tokensB) {
    bag.set(token, (bag.get(token) ?? 0) + 1);
  }
  let common = 0;
  for (const token of tokensA) {
    const available = bag.get(token) ?? 0;
    if (available > 0) {
      common += 1;
      bag.set(token, available - 1);
    }
  }
  return common / Math.min(tokensA.length, tokensB.length);
}

/**
 * True when two raw texts are the same quote body with lines added or
 * removed (forward, re-send with a new signature), as opposed to two
 * independently written offers that merely share extracted values.
 */
export function textsAreNearDuplicates(rawA: string, rawB: string): boolean {
  return textContainment(rawA, rawB) >= NEAR_DUPLICATE_CONTAINMENT_THRESHOLD;
}
