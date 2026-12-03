import {
  computeFieldsFingerprint,
  textsAreNearDuplicates,
} from './fingerprint.ts';
import type {
  CurrencyCode,
  EvaluatedQuote,
  ExtractedQuoteData,
  ExtractionMethod,
  RawQuoteInput,
  RfqParameters,
  ValidationStatus,
} from './types.ts';

export interface QuoteEvaluationInput {
  input: RawQuoteInput;
  extracted: ExtractedQuoteData;
  extractionMethod: ExtractionMethod;
  canonicalHash: string;
}

function roundCurrency(value: number): number {
  return Math.round(value * 100) / 100;
}

function convertToUsd(
  amount: number | null,
  currency: CurrencyCode | null,
  params: RfqParameters
): number | null {
  if (amount === null || currency === null) {
    return null;
  }
  switch (currency) {
    case 'USD':
      return roundCurrency(amount);
    case 'EUR':
      return roundCurrency(amount * params.eurToUsdRate);
    case 'GBP':
      return roundCurrency(amount * params.gbpToUsdRate);
  }
}

function collectGaps(
  extracted: ExtractedQuoteData,
  params: RfqParameters
): string[] {
  const gaps: string[] = [];

  if (extracted.powerValue === null || extracted.powerUnit === null) {
    gaps.push('Potencia nominal faltante');
  } else if (
    extracted.powerUnit !== params.requiredUnit ||
    extracted.ratingRegime !== params.requiredRegime
  ) {
    if (extracted.ratingRegime === 'UNKNOWN') {
      gaps.push(
        `Régimen ISO 8528 no especificado (se requiere ${params.requiredUnit} ${params.requiredRegime})`
      );
    } else {
      gaps.push(
        `Régimen/unidad no comparable: ${extracted.powerValue} ${extracted.powerUnit} ${extracted.ratingRegime} (se requiere ${params.requiredUnit} ${params.requiredRegime})`
      );
    }
  }

  if (extracted.priceAmount === null || extracted.currency === null) {
    gaps.push('Precio o divisa faltante');
  }

  if (extracted.warrantyMonths === null) {
    gaps.push('Garantía no especificada');
  }

  return gaps;
}

function classifyQuote(
  extracted: ExtractedQuoteData,
  gaps: string[],
  params: RfqParameters
): {
  status: ValidationStatus;
  statusReason: string;
  isComparable: boolean;
} {
  if (
    extracted.powerValue === null ||
    extracted.powerUnit === null ||
    extracted.priceAmount === null ||
    extracted.currency === null
  ) {
    return {
      status: 'INCOMPLETE_DATA',
      statusReason:
        'Datos técnicos o comerciales incompletos (falta potencia o precio).',
      isComparable: false,
    };
  }

  if (
    extracted.powerUnit !== params.requiredUnit ||
    extracted.ratingRegime !== params.requiredRegime
  ) {
    return {
      status: 'NON_COMPARABLE_RATING',
      statusReason: `ISO 8528 estricto exige ${params.requiredUnit} ${params.requiredRegime}; recibido ${extracted.powerValue} ${extracted.powerUnit} ${extracted.ratingRegime}. Prohibido asumir factor de potencia o equivalencias PRP/ESP/LTP -> COP.`,
      isComparable: false,
    };
  }

  if (extracted.powerValue < params.minPowerKw) {
    return {
      status: 'BELOW_MIN_POWER',
      statusReason: `Potencia ${extracted.powerValue} ${params.requiredUnit} ${params.requiredRegime} inferior al mínimo requerido de ${params.minPowerKw} ${params.requiredUnit} ${params.requiredRegime}.`,
      isComparable: false,
    };
  }

  if (gaps.length > 0) {
    return {
      status: 'VALID_WITH_GAPS',
      statusReason: `Cumple potencia mínima (${extracted.powerValue} kW COP); presenta observaciones: ${gaps.join('; ')}.`,
      isComparable: true,
    };
  }

  return {
    status: 'VALID',
    statusReason: `Cumple íntegramente los requisitos técnicos (>= ${params.minPowerKw} kW COP) y comerciales.`,
    isComparable: true,
  };
}

/**
 * Deterministic RFQ evaluation engine enforcing ISO 8528 strict rating checks,
 * SHA-256 canonical deduplication (plus extracted-fields near-duplicate
 * detection for forwards, I-3), FX normalization, gap detection, and ranking.
 */
export function evaluateQuotes(
  quotes: QuoteEvaluationInput[],
  params: RfqParameters
): EvaluatedQuote[] {
  const seenHashes = new Map<string, { id: string; label: string }>();
  const seenFields = new Map<
    string,
    Array<{ id: string; label: string; rawText: string }>
  >();

  const evaluated: EvaluatedQuote[] = quotes.map((item) => {
    const existing = seenHashes.get(item.canonicalHash);
    if (existing) {
      return {
        id: item.input.id,
        label: item.input.label,
        rawText: item.input.rawText,
        receivedAt: item.input.receivedAt,
        extractionMethod: item.extractionMethod,
        canonicalHash: item.canonicalHash,
        duplicateOfId: existing.id,
        duplicateOfLabel: existing.label,
        extracted: item.extracted,
        normalizedUsd: null,
        status: 'DUPLICATE_EXCLUDED',
        statusReason: `Duplicado exacto de ${existing.label} (huella canónica SHA-256 coincidente). Excluida del ranking.`,
        gaps: [],
        isComparable: false,
        rank: null,
      };
    }

    // Casi-duplicados (I-3): la huella de texto difiere (reenvío con líneas
    // añadidas: encabezado de reenvío, firma nueva), pero los campos
    // extraídos coinciden con una oferta previa Y el cuerpo del texto es
    // el mismo (contención de tokens alta). Ambas condiciones son
    // necesarias: hay ofertas genuinamente distintas que comparten todos
    // los valores extraídos y no deben colapsar.
    const fieldsFingerprint = computeFieldsFingerprint(item.extracted);
    if (fieldsFingerprint !== null) {
      const candidates = seenFields.get(fieldsFingerprint) ?? [];
      const fieldsMatch = candidates.find((candidate) =>
        textsAreNearDuplicates(item.input.rawText, candidate.rawText)
      );
      if (fieldsMatch) {
        return {
          id: item.input.id,
          label: item.input.label,
          rawText: item.input.rawText,
          receivedAt: item.input.receivedAt,
          extractionMethod: item.extractionMethod,
          canonicalHash: item.canonicalHash,
          duplicateOfId: fieldsMatch.id,
          duplicateOfLabel: fieldsMatch.label,
          extracted: item.extracted,
          normalizedUsd: null,
          status: 'DUPLICATE_EXCLUDED',
          statusReason: `Duplicado por campos de ${fieldsMatch.label}: la huella de texto difiere (reenvío con líneas añadidas), pero los campos extraídos y el cuerpo coinciden con la oferta original. Excluida del ranking.`,
          gaps: [],
          isComparable: false,
          rank: null,
        };
      }
    }

    seenHashes.set(item.canonicalHash, {
      id: item.input.id,
      label: item.input.label,
    });
    if (fieldsFingerprint !== null) {
      const entries = seenFields.get(fieldsFingerprint) ?? [];
      entries.push({
        id: item.input.id,
        label: item.input.label,
        rawText: item.input.rawText,
      });
      seenFields.set(fieldsFingerprint, entries);
    }

    const gaps = collectGaps(item.extracted, params);
    const { status, statusReason, isComparable } = classifyQuote(
      item.extracted,
      gaps,
      params
    );
    const normalizedUsd = convertToUsd(
      item.extracted.priceAmount,
      item.extracted.currency,
      params
    );

    return {
      id: item.input.id,
      label: item.input.label,
      rawText: item.input.rawText,
      receivedAt: item.input.receivedAt,
      extractionMethod: item.extractionMethod,
      canonicalHash: item.canonicalHash,
      duplicateOfId: null,
      duplicateOfLabel: null,
      extracted: item.extracted,
      normalizedUsd,
      status,
      statusReason,
      gaps,
      isComparable,
      rank: null,
    };
  });

  const comparable = evaluated
    .filter((q) => q.isComparable && q.normalizedUsd !== null)
    .sort((a, b) => {
      const priceDiff = (a.normalizedUsd ?? 0) - (b.normalizedUsd ?? 0);
      if (priceDiff !== 0) {
        return priceDiff;
      }
      const powerDiff = (b.extracted.powerValue ?? 0) - (a.extracted.powerValue ?? 0);
      if (powerDiff !== 0) {
        return powerDiff;
      }
      return a.receivedAt.localeCompare(b.receivedAt);
    });

  const rankById = new Map<string, number>();
  comparable.forEach((quote, index) => {
    rankById.set(quote.id, index + 1);
  });

  return evaluated.map((quote) => ({
    ...quote,
    rank: rankById.get(quote.id) ?? null,
  }));
}
