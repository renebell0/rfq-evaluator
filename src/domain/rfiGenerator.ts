import type { EvaluatedQuote, RfiDraft } from './types.ts';

function buildDefaultSubject(quote: EvaluatedQuote): string {
  const ref = quote.extracted.quoteCode
    ? ` (${quote.extracted.quoteCode})`
    : '';
  const supplier = quote.extracted.supplierName ?? quote.label;
  return `Solicitud de aclaración técnica/comercial (RFI) - ${supplier}${ref}`;
}

function buildDefaultBody(quote: EvaluatedQuote): string {
  const supplier = quote.extracted.supplierName ?? quote.label;
  const ref = quote.extracted.quoteCode
    ? ` referente a su cotización ${quote.extracted.quoteCode}`
    : '';
  const bulletList = quote.gaps.map((gap) => `- ${gap}`).join('\n');

  return [
    `Estimado equipo de ${supplier},`,
    '',
    `En el marco de la evaluación técnica y comercial de grupos electrógenos${ref}, solicitamos confirmar por escrito los siguientes puntos antes de emitir la adjudicación:`,
    '',
    bulletList,
    '',
    'Agradecemos remitir la documentación respaldatoria (ficha técnica ISO 8528 con potencia en kW COP y condiciones de garantía) a la brevedad.',
    '',
    'Atentamente,',
    'Equipo de Compras Técnicas / Evaluación RFQ',
  ].join('\n');
}

/**
 * Generates Human-in-the-Loop RFI drafts for non-duplicate quotes that have
 * detected gaps, non-comparable ISO 8528 ratings, or incomplete data.
 * All drafts enforce `sendLocked: true`.
 */
export function generateRfiDrafts(
  quotes: EvaluatedQuote[],
  existingDrafts: RfiDraft[] = []
): RfiDraft[] {
  const existingByQuoteId = new Map(
    existingDrafts.map((draft) => [draft.quoteId, draft])
  );

  return quotes
    .filter(
      (quote) =>
        quote.status !== 'DUPLICATE_EXCLUDED' &&
        (quote.gaps.length > 0 ||
          quote.status === 'NON_COMPARABLE_RATING' ||
          quote.status === 'INCOMPLETE_DATA')
    )
    .map((quote) => {
      const existing = existingByQuoteId.get(quote.id);
      const supplierName = quote.extracted.supplierName ?? quote.label;

      if (existing) {
        return {
          ...existing,
          supplierLabel: quote.label,
          supplierName,
          gaps: quote.gaps,
          sendLocked: true as const,
        };
      }

      return {
        id: `rfi-${quote.id}`,
        quoteId: quote.id,
        supplierLabel: quote.label,
        supplierName,
        subject: buildDefaultSubject(quote),
        body: buildDefaultBody(quote),
        gaps: quote.gaps,
        sendLocked: true as const,
        lastEditedAt: null,
        copiedAt: null,
      };
    });
}
