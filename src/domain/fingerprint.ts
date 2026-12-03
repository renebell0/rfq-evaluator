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
