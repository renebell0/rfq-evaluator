/**
 * Shared deterministic delivery-time logic.
 *
 * Single source of truth used by BOTH extraction paths:
 * - the local parser (`src/domain/localExtractor.ts`), and
 * - the AI edge function (`functions/api/extract.ts`), which must never let
 *   the model convert units: the model reports the delivery time exactly as
 *   written (value + unit) and this module performs the conversion.
 */

export type DeliveryUnit = 'days' | 'weeks' | 'months';

export const DELIVERY_UNITS: readonly DeliveryUnit[] = ['days', 'weeks', 'months'];

/** Plausibility ceiling for a converted delivery time, in weeks. */
export const MAX_PLAUSIBLE_DELIVERY_WEEKS = 104;

export function isDeliveryUnit(value: unknown): value is DeliveryUnit {
  return (
    typeof value === 'string' &&
    (DELIVERY_UNITS as readonly string[]).includes(value)
  );
}

/**
 * Maps a raw unit token as written in a quote (Spanish or English,
 * singular or plural) to the canonical DeliveryUnit. Returns null for
 * anything outside the enum.
 */
export function normalizeDeliveryUnitToken(token: string): DeliveryUnit | null {
  const normalized = token.trim().toLowerCase();
  if (
    normalized.startsWith('día') ||
    normalized.startsWith('dia') ||
    normalized.startsWith('day')
  ) {
    return 'days';
  }
  if (
    normalized.startsWith('semana') ||
    normalized.startsWith('week')
  ) {
    return 'weeks';
  }
  if (normalized.startsWith('mes') || normalized.startsWith('month')) {
    return 'months';
  }
  return null;
}

/**
 * Deterministic conversion to weeks: days -> ceil(n/7), months -> n*4,
 * weeks -> n. Returns null for non-positive or non-finite values.
 */
export function convertDeliveryToWeeks(
  value: number,
  unit: DeliveryUnit
): number | null {
  if (!Number.isFinite(value) || value <= 0) {
    return null;
  }
  if (unit === 'days') {
    return Math.ceil(value / 7);
  }
  if (unit === 'months') {
    return value * 4;
  }
  return value;
}

export function isPlausibleDeliveryWeeks(weeks: number | null): boolean {
  return weeks !== null && weeks >= 1 && weeks <= MAX_PLAUSIBLE_DELIVERY_WEEKS;
}

export interface ParsedDelivery {
  value: number;
  unit: DeliveryUnit;
  weeks: number;
}

/**
 * Deterministically parses the delivery fragment of a quote text
 * (e.g. "entrega 21 días", "Lead time: 12 weeks"). This is the exact logic
 * the local parser has always used; the edge function uses it to
 * cross-check whatever the AI model claims.
 */
export function parseDeliveryFromText(rawText: string): ParsedDelivery | null {
  const regex =
    /(?:entrega|plazo(?:\s+de\s+entrega)?|delivery|lead\s+time)[^\n\r.;]{0,40}?(\d+)\s*(semanas|weeks|semana|week|d[ií]as|days|meses|months|mes|month)\b/gi;
  for (const match of rawText.matchAll(regex)) {
    // "Plazo de garantía: 12 meses" is a warranty term, not a delivery time:
    // skip fragments whose keyword-to-value span talks about warranty and
    // keep looking for a real delivery fragment (battery group F3). The
    // warranty itself is extracted separately and is unaffected.
    if (/(?:garant[ií]a|warranty)/i.test(match[0])) {
      continue;
    }

    const value = Number.parseInt(match[1], 10);
    const unit = normalizeDeliveryUnitToken(match[2]);
    if (unit === null) {
      continue;
    }

    const weeks = convertDeliveryToWeeks(value, unit);
    if (weeks === null) {
      continue;
    }

    return { value, unit, weeks };
  }
  return null;
}
