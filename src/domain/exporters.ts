import type {
  AuditEvent,
  EvaluatedQuote,
  RfiDraft,
  RfqParameters,
} from './types.ts';

function formatUsd(value: number | null): string {
  if (value === null) {
    return '—';
  }
  return `USD ${value.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatOriginalPrice(quote: EvaluatedQuote): string {
  if (quote.extracted.priceAmount === null || quote.extracted.currency === null) {
    return '—';
  }
  return `${quote.extracted.currency} ${quote.extracted.priceAmount.toLocaleString('en-US', {
    maximumFractionDigits: 2,
  })}`;
}

function formatPower(quote: EvaluatedQuote): string {
  if (quote.extracted.powerValue === null || quote.extracted.powerUnit === null) {
    return '—';
  }
  return `${quote.extracted.powerValue} ${quote.extracted.powerUnit} ${quote.extracted.ratingRegime}`;
}

export function exportToMarkdown(
  quotes: EvaluatedQuote[],
  params: RfqParameters,
  rfiDrafts: RfiDraft[],
  auditLog: AuditEvent[]
): string {
  const comparableCount = quotes.filter((q) => q.isComparable).length;
  const duplicateCount = quotes.filter(
    (q) => q.status === 'DUPLICATE_EXCLUDED'
  ).length;
  const bestOffer = quotes.find((q) => q.rank === 1);

  const lines: string[] = [
    '# Reporte de Evaluación RFQ — Generadores ISO 8528',
    '',
    '## 1. Parámetros de Evaluación',
    `- **Potencia mínima requerida:** ${params.minPowerKw} ${params.requiredUnit} ${params.requiredRegime}`,
    `- **Tipo de cambio EUR -> USD:** ${params.eurToUsdRate}`,
    `- **Tipo de cambio GBP -> USD:** ${params.gbpToUsdRate}`,
    `- **Ofertas recibidas:** ${quotes.length} | **Comparables:** ${comparableCount} | **Duplicadas excluidas:** ${duplicateCount}`,
    `- **Mejor oferta comparable:** ${bestOffer ? `${bestOffer.label} (${formatUsd(bestOffer.normalizedUsd)})` : 'Ninguna'}`,
    '',
    '## 2. Matriz Comparativa',
    '| Ranking | Etiqueta | Proveedor | Potencia / Régimen | Precio Original | USD Normalizado | Estado | Observaciones / Gaps |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
  ];

  for (const q of quotes) {
    const rankStr = q.rank !== null ? `#${q.rank}` : '—';
    const supplier = q.extracted.supplierName ?? '—';
    const gapsStr =
      q.status === 'DUPLICATE_EXCLUDED'
        ? `Duplicado de ${q.duplicateOfLabel ?? q.duplicateOfId ?? 'original'}`
        : q.gaps.length > 0
          ? q.gaps.join('; ')
          : 'Sin observaciones';

    lines.push(
      `| ${rankStr} | ${q.label} | ${supplier} | ${formatPower(q)} | ${formatOriginalPrice(q)} | ${formatUsd(q.normalizedUsd)} | ${q.status} | ${gapsStr} |`
    );
  }

  lines.push('', '## 3. Borradores RFI (Human-in-the-Loop)');
  if (rfiDrafts.length === 0) {
    lines.push('_No se generaron borradores RFI._');
  } else {
    for (const draft of rfiDrafts) {
      lines.push(
        `### ${draft.supplierLabel} — ${draft.supplierName}`,
        `- **Asunto:** ${draft.subject}`,
        `- **Envío automático bloqueado:** ${draft.sendLocked ? 'Sí (Human-in-the-Loop)' : 'No'}`,
        '',
        '```text',
        draft.body,
        '```',
        ''
      );
    }
  }

  lines.push('## 4. Registro de Auditoría');
  if (auditLog.length === 0) {
    lines.push('_Sin eventos registrados._');
  } else {
    for (const event of auditLog) {
      lines.push(
        `- \`${event.timestamp}\` **[${event.type}]** ${event.summary}${event.details ? ` (${event.details})` : ''}`
      );
    }
  }

  return lines.join('\n');
}

export function exportToJson(
  quotes: EvaluatedQuote[],
  params: RfqParameters,
  rfiDrafts: RfiDraft[],
  auditLog: AuditEvent[]
): string {
  const comparable = quotes.filter((q) => q.isComparable);
  const duplicates = quotes.filter((q) => q.status === 'DUPLICATE_EXCLUDED');
  const blocked = quotes.filter(
    (q) => !q.isComparable && q.status !== 'DUPLICATE_EXCLUDED'
  );

  const payload = {
    exportedAt: new Date().toISOString(),
    parameters: params,
    summary: {
      totalReceived: quotes.length,
      comparableCount: comparable.length,
      blockedCount: blocked.length,
      duplicateCount: duplicates.length,
      bestOfferId: quotes.find((q) => q.rank === 1)?.id ?? null,
    },
    quotes,
    rfiDrafts,
    auditLog,
  };

  return JSON.stringify(payload, null, 2);
}
