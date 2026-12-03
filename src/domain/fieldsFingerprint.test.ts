import { describe, expect, it } from 'vitest';
import { evaluateQuotes, type QuoteEvaluationInput } from './evaluator.ts';
import {
  computeCanonicalHash,
  computeFieldsFingerprint,
  textContainment,
  textsAreNearDuplicates,
} from './fingerprint.ts';
import { extractQuoteLocally } from './localExtractor.ts';
import { DEFAULT_RFQ_PARAMETERS, type RawQuoteInput } from './types.ts';

const ORIGINAL_TEXT = `De: Laura Méndez <ventas@genpower.com>
Asunto: Cotización generador

Estimados:

Nuestra oferta: equipo GP-1350 de 1.350 kW COP, apto para operación continua en planta. El precio es USD 198.000. Plazo de entrega: 3 semanas. Garantía: 12 meses. Quedamos atentos a sus comentarios y a disposición para una visita técnica sin cargo.

Saludos cordiales,
Laura Méndez
GenPower S.A.`;

const FORWARDED_TEXT = `----- Mensaje reenviado por J. Pérez el 03/12/2026 -----
${ORIGINAL_TEXT}`;

const NEW_SIGNATURE_TEXT = `De: Laura Méndez <ventas@genpower.com>
Asunto: Cotización generador

Estimados:

Nuestra oferta: equipo GP-1350 de 1.350 kW COP, apto para operación continua en planta. El precio es USD 198.000. Plazo de entrega: 3 semanas. Garantía: 12 meses. Quedamos atentos a sus comentarios y a disposición para una visita técnica sin cargo.

Atentamente,
Equipo Comercial
GenPower S.A.
Tel: +54 11 5555 0100 | www.genpower.example`;

async function toInput(
  id: string,
  label: string,
  rawText: string,
  receivedAt: string,
): Promise<QuoteEvaluationInput> {
  const input: RawQuoteInput = { id, label, rawText, receivedAt };
  return {
    input,
    extracted: extractQuoteLocally(rawText),
    extractionMethod: 'LOCAL_FALLBACK',
    canonicalHash: await computeCanonicalHash(rawText),
  };
}

describe('computeFieldsFingerprint (I-3)', () => {
  it('is null when the commercial core (power or price) is missing', () => {
    const noPrice = extractQuoteLocally(
      'Proveedor: GenPower\nPotencia: 1.350 kW COP\nGarantía: 12 meses',
    );
    expect(noPrice.priceAmount).toBeNull();
    expect(computeFieldsFingerprint(noPrice)).toBeNull();

    const noPower = extractQuoteLocally(
      'Proveedor: GenPower\nPrecio: USD 198.000\nGarantía: 12 meses',
    );
    expect(noPower.powerValue).toBeNull();
    expect(computeFieldsFingerprint(noPower)).toBeNull();
  });

  it('is stable across supplier-name casing/punctuation noise', () => {
    const a = extractQuoteLocally(ORIGINAL_TEXT);
    const b = { ...a, supplierName: '  LAURA   méndez ' };
    expect(computeFieldsFingerprint(a)).not.toBeNull();
    expect(computeFieldsFingerprint(b)).toBe(computeFieldsFingerprint(a));
  });

  it('changes when only the warranty or only the delivery changes (different commercial offer)', () => {
    const base = extractQuoteLocally(ORIGINAL_TEXT);
    const fp = computeFieldsFingerprint(base);
    expect(fp).not.toBeNull();
    expect(
      computeFieldsFingerprint({ ...base, warrantyMonths: 24 }),
    ).not.toBe(fp);
    expect(
      computeFieldsFingerprint({ ...base, deliveryWeeks: 6 }),
    ).not.toBe(fp);
  });
});

describe('textsAreNearDuplicates (I-3)', () => {
  it('accepts a forward with an added header line (containment 1)', () => {
    expect(textContainment(ORIGINAL_TEXT, FORWARDED_TEXT)).toBe(1);
    expect(textsAreNearDuplicates(ORIGINAL_TEXT, FORWARDED_TEXT)).toBe(true);
  });

  it('accepts the same body with a replaced signature block', () => {
    expect(textsAreNearDuplicates(ORIGINAL_TEXT, NEW_SIGNATURE_TEXT)).toBe(
      true,
    );
  });
});

describe('evaluator — near-duplicate detection (I-3)', () => {
  it('excludes a forwarded copy (extra header line) as DUPLICATE_EXCLUDED by fields, referencing the original', async () => {
    const results = evaluateQuotes(
      [
        await toInput('q-orig', 'Oferta Original', ORIGINAL_TEXT, '2026-12-03T08:00:00Z'),
        await toInput('q-fwd', 'Oferta Reenvío', FORWARDED_TEXT, '2026-12-03T09:00:00Z'),
      ],
      DEFAULT_RFQ_PARAMETERS,
    );

    const original = results.find((q) => q.id === 'q-orig')!;
    const forwarded = results.find((q) => q.id === 'q-fwd')!;

    expect(original.status).not.toBe('DUPLICATE_EXCLUDED');
    expect(forwarded.status).toBe('DUPLICATE_EXCLUDED');
    expect(forwarded.duplicateOfId).toBe('q-orig');
    expect(forwarded.duplicateOfLabel).toBe('Oferta Original');
    expect(forwarded.statusReason).toContain('Duplicado por campos');
    expect(forwarded.isComparable).toBe(false);
    expect(forwarded.rank).toBeNull();
  });

  it('excludes the same quote re-sent with a different signature', async () => {
    const results = evaluateQuotes(
      [
        await toInput('q-orig', 'Oferta Original', ORIGINAL_TEXT, '2026-12-03T08:00:00Z'),
        await toInput('q-resig', 'Oferta Reenviada', NEW_SIGNATURE_TEXT, '2026-12-03T10:00:00Z'),
      ],
      DEFAULT_RFQ_PARAMETERS,
    );

    const resent = results.find((q) => q.id === 'q-resig')!;
    expect(resent.status).toBe('DUPLICATE_EXCLUDED');
    expect(resent.duplicateOfId).toBe('q-orig');
  });

  it('does NOT exclude a different offer with the same power but different price and supplier', async () => {
    const otherText = `De: Carlos Ruiz <ventas@voltandes.com>
Asunto: Cotización generador

Estimados:

Nuestra oferta: equipo VA-1400 de 1.350 kW COP. El precio es USD 210.500. Plazo de entrega: 5 semanas. Garantía: 18 meses.

Saludos,
Carlos Ruiz
VoltAndes Ltda.`;

    const results = evaluateQuotes(
      [
        await toInput('q-orig', 'Oferta Original', ORIGINAL_TEXT, '2026-12-03T08:00:00Z'),
        await toInput('q-other', 'Oferta Distinta', otherText, '2026-12-03T09:30:00Z'),
      ],
      DEFAULT_RFQ_PARAMETERS,
    );

    const other = results.find((q) => q.id === 'q-other')!;
    expect(other.status).not.toBe('DUPLICATE_EXCLUDED');
    expect(other.duplicateOfId).toBeNull();
  });

  it('does NOT collapse two genuinely different offers that share every extracted field (battery pair 212/821 guard)', async () => {
    const textEn = `From: Tomás Aguirre <sales@primepowergmbh.com>
Subject: Generator set quotation

Dear Sirs,

We offer a GEN-1400 generator set rated at 1,300 kW COP. Total price of 140,000 USD. Lead time 15 days. Warranty: 1 year.

Best regards,
Martín Rojas
PrimePower GmbH`;

    const textEs = `De: Tomás Aguirre <ventas@atlaspowersolutions.com>
Asunto: Cotización

Estimados:

Nuestra oferta: equipo AP-1600 de 1300 kW COP. El precio es USD 140000. Plazo de entrega: 3 semanas. 12 meses de garantía.

Saludos cordiales,
Emma Wilson
Atlas Power Solutions`;

    const extractedEn = extractQuoteLocally(textEn);
    const extractedEs = extractQuoteLocally(textEs);

    // Precondition of this guard test: the fields fingerprints DO coincide
    // (same contact name and same commercial values) — only the body text
    // tells them apart, so the overlap guard is what must save them.
    expect(computeFieldsFingerprint(extractedEn)).not.toBeNull();
    expect(computeFieldsFingerprint(extractedEs)).toBe(
      computeFieldsFingerprint(extractedEn),
    );
    expect(textsAreNearDuplicates(textEn, textEs)).toBe(false);

    const results = evaluateQuotes(
      [
        await toInput('q-en', 'Oferta EN', textEn, '2026-12-03T08:00:00Z'),
        await toInput('q-es', 'Oferta ES', textEs, '2026-12-03T09:00:00Z'),
      ],
      DEFAULT_RFQ_PARAMETERS,
    );

    expect(results.find((q) => q.id === 'q-en')!.status).not.toBe(
      'DUPLICATE_EXCLUDED',
    );
    expect(results.find((q) => q.id === 'q-es')!.status).not.toBe(
      'DUPLICATE_EXCLUDED',
    );
  });

  it('keeps detecting the exact duplicate through the text-hash path', async () => {
    const results = evaluateQuotes(
      [
        await toInput('q-orig', 'Oferta Original', ORIGINAL_TEXT, '2026-12-03T08:00:00Z'),
        await toInput('q-copy', 'Oferta Copia', ORIGINAL_TEXT, '2026-12-03T09:00:00Z'),
      ],
      DEFAULT_RFQ_PARAMETERS,
    );

    const copy = results.find((q) => q.id === 'q-copy')!;
    expect(copy.status).toBe('DUPLICATE_EXCLUDED');
    expect(copy.duplicateOfId).toBe('q-orig');
    expect(copy.statusReason).toContain('huella canónica SHA-256');
  });
});
