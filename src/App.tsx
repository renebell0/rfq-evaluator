import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AuditTrailPanel } from './components/AuditTrailPanel.tsx';
import { ComparisonMatrix } from './components/ComparisonMatrix.tsx';
import { HeaderBar } from './components/HeaderBar.tsx';
import {
  QuoteInputForm,
  type BatchInputItem,
} from './components/QuoteInputForm.tsx';
import { RfiDraftsPanel } from './components/RfiDraftsPanel.tsx';
import { RfqParametersBar } from './components/RfqParametersBar.tsx';
import { BASE_CASE_QUOTES } from './domain/baseCase.ts';
import { evaluateQuotes } from './domain/evaluator.ts';
import { exportToJson, exportToMarkdown } from './domain/exporters.ts';
import { computeCanonicalHash } from './domain/fingerprint.ts';
import { extractQuoteLocally } from './domain/localExtractor.ts';
import { generateRfiDrafts } from './domain/rfiGenerator.ts';
import {
  DEFAULT_RFQ_PARAMETERS,
  type AuditEvent,
  type RfiDraft,
  type RfqParameters,
} from './domain/types.ts';
import {
  ingestQuotesBatch,
  ingestQuoteText,
  type IngestibleQuoteRecord,
} from './services/quoteIngestion.ts';
import {
  clearAppState,
  createDebouncedStateSaver,
  loadAppState,
} from './services/storage.ts';

function createAuditEvent(
  type: AuditEvent['type'],
  summary: string,
  details?: string,
): AuditEvent {
  const id =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `evt-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  return {
    id,
    timestamp: new Date().toISOString(),
    type,
    summary,
    details,
  };
}

async function buildBaseCaseRecords(): Promise<IngestibleQuoteRecord[]> {
  return Promise.all(
    BASE_CASE_QUOTES.map(async (input) => ({
      input,
      extracted: extractQuoteLocally(input.rawText),
      extractionMethod: 'LOCAL_FALLBACK' as const,
      canonicalHash: await computeCanonicalHash(input.rawText),
    })),
  );
}

function triggerFileDownload(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

async function copyTextToClipboard(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  document.execCommand('copy');
  document.body.removeChild(textarea);
}

export default function App() {
  const [records, setRecords] = useState<IngestibleQuoteRecord[]>([]);
  const [params, setParams] = useState<RfqParameters>(DEFAULT_RFQ_PARAMETERS);
  const [rfiDraftOverrides, setRfiDraftOverrides] = useState<RfiDraft[]>([]);
  const [auditLog, setAuditLog] = useState<AuditEvent[]>([]);
  const [isReady, setIsReady] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{
    processed: number;
    total: number;
  } | null>(null);
  const [lastNotice, setLastNotice] = useState<{
    kind: 'info' | 'warn' | 'valid';
    text: string;
  } | null>(null);

  const debouncedSaverRef = useRef(createDebouncedStateSaver(300));

  const initializeBaseCase = useCallback(async (reasonLabel: string) => {
    const baseRecords = await buildBaseCaseRecords();
    const initialQuotes = evaluateQuotes(baseRecords, DEFAULT_RFQ_PARAMETERS);
    const initialDrafts = generateRfiDrafts(initialQuotes);
    const initialAudit = [
      createAuditEvent(
        'BASE_LOADED',
        reasonLabel,
        `${baseRecords.length} cotizaciones precargadas (A, B, C, A2).`,
      ),
    ];

    setRecords(baseRecords);
    setParams(DEFAULT_RFQ_PARAMETERS);
    setRfiDraftOverrides(initialDrafts);
    setAuditLog(initialAudit);
    setLastNotice(null);
    setIsReady(true);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const persisted = await loadAppState();
      if (cancelled) {
        return;
      }
      if (persisted && persisted.records.length > 0) {
        setRecords(persisted.records);
        setParams(persisted.params);
        setRfiDraftOverrides(persisted.rfiDrafts);
        setAuditLog(persisted.auditLog);
        setIsReady(true);
        return;
      }
      await initializeBaseCase('Carga inicial del caso base (A, B, C, A2)');
    })();

    return () => {
      cancelled = true;
      debouncedSaverRef.current.cancelPending();
    };
  }, [initializeBaseCase]);

  const evaluatedQuotes = useMemo(
    () => evaluateQuotes(records, params),
    [records, params],
  );

  const rfiDrafts = useMemo(
    () => generateRfiDrafts(evaluatedQuotes, rfiDraftOverrides),
    [evaluatedQuotes, rfiDraftOverrides],
  );

  useEffect(() => {
    if (!isReady) {
      return;
    }
    debouncedSaverRef.current.scheduleSave({
      records,
      params,
      rfiDrafts,
      auditLog,
    });
  }, [isReady, records, params, rfiDrafts, auditLog]);

  const nextDefaultLabel = useMemo(() => {
    const index = records.length;
    const letterCode = 65 + (index % 26);
    return `Oferta ${String.fromCharCode(letterCode)}${index >= 26 ? Math.floor(index / 26) : ''}`;
  }, [records.length]);

  const handleParamsChange = (nextParams: RfqParameters) => {
    setParams(nextParams);
    setAuditLog((prev) => [
      createAuditEvent(
        'PARAMS_UPDATED',
        `Parámetros actualizados: mín ${nextParams.minPowerKw} kW COP, EUR/USD ${nextParams.eurToUsdRate}, GBP/USD ${nextParams.gbpToUsdRate}`,
      ),
      ...prev,
    ]);
  };

  const handleSubmitQuote = async (label: string, rawText: string) => {
    setIsSubmitting(true);
    try {
      const id = `quote-${Date.now()}`;
      const receivedAt = new Date().toISOString();
      const result = await ingestQuoteText({
        id,
        label,
        rawText,
        receivedAt,
        existingRecords: records,
      });

      const nextRecords = [...records, result];
      setRecords(nextRecords);

      if (result.isDuplicate) {
        setAuditLog((prev) => [
          createAuditEvent(
            'DUPLICATE_DETECTED',
            `${label} excluida como duplicado de ${result.duplicateOfLabel ?? 'oferta previa'}`,
            `SHA-256 ${result.canonicalHash.slice(0, 16)}… · Sin llamada a IA`,
          ),
          ...prev,
        ]);
        setLastNotice({
          kind: 'warn',
          text: `Duplicado detectado: ${label} coincide exactamente con ${result.duplicateOfLabel ?? 'una oferta previa'} (excluida del ranking, $0 IA).`,
        });
      } else {
        setAuditLog((prev) => [
          createAuditEvent(
            'QUOTE_INGESTED',
            `${label} ingresada vía ${result.extractionMethod}`,
            result.fallbackReason ??
              `SHA-256 ${result.canonicalHash.slice(0, 16)}…`,
          ),
          ...prev,
        ]);
        setLastNotice({
          kind: result.extractionMethod === 'AI_EDGE' ? 'valid' : 'info',
          text:
            result.extractionMethod === 'AI_EDGE'
              ? `${label} extraída con AI_EDGE y evaluada contra ISO 8528.`
              : `${label} evaluada con LOCAL_FALLBACK (${result.fallbackReason ?? 'motor local'}).`,
        });
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmitBatch = async (
    items: BatchInputItem[],
    sourceDescription: string,
  ) => {
    if (items.length === 0) {
      return;
    }
    setIsSubmitting(true);
    setBatchProgress({ processed: 0, total: items.length });

    try {
      const baseTime = Date.now();
      const startIndex = records.length;
      const batchItems = items.map((item, idx) => ({
        id: `quote-${baseTime}-${idx}`,
        label: item.label?.trim() || `Oferta #${startIndex + idx + 1}`,
        rawText: item.rawText,
        receivedAt: new Date(baseTime + idx).toISOString(),
      }));

      const summary = await ingestQuotesBatch(batchItems, records, {
        onProgress: (processed, total) => {
          setBatchProgress({ processed, total });
        },
      });

      setRecords((prev) => [...prev, ...summary.results]);

      const newEvents: AuditEvent[] = [
        createAuditEvent(
          'QUOTE_INGESTED',
          `Lote procesado (${sourceDescription}): ${summary.ingestedCount} nuevas, ${summary.duplicateCount} duplicadas`,
          `AI_EDGE: ${summary.aiEdgeCount} · LOCAL_FALLBACK: ${summary.localFallbackCount}`,
        ),
      ];

      if (summary.duplicateCount > 0) {
        newEvents.push(
          createAuditEvent(
            'DUPLICATE_DETECTED',
            `${summary.duplicateCount} duplicados excluidos automáticamente en el lote ($0 IA)`,
          ),
        );
      }

      setAuditLog((prev) => [...newEvents, ...prev]);
      setLastNotice({
        kind: summary.duplicateCount > 0 ? 'info' : 'valid',
        text: `Lote completado: ${summary.ingestedCount} cotizaciones nuevas evaluadas y ${summary.duplicateCount} duplicadas excluidas.`,
      });
    } finally {
      setIsSubmitting(false);
      setBatchProgress(null);
    }
  };

  const handleEditRfiDraft = (
    draftId: string,
    field: 'subject' | 'body',
    value: string,
  ) => {
    const now = new Date().toISOString();
    const targetDraft = rfiDrafts.find((d) => d.id === draftId);
    const shouldLogEdit = targetDraft && targetDraft.lastEditedAt === null;

    setRfiDraftOverrides(
      rfiDrafts.map((draft) =>
        draft.id === draftId
          ? {
              ...draft,
              [field]: value,
              lastEditedAt: now,
            }
          : draft,
      ),
    );

    if (shouldLogEdit && targetDraft) {
      setAuditLog((prev) => [
        createAuditEvent(
          'RFI_EDITED',
          `Borrador RFI editado para ${targetDraft.supplierLabel}`,
        ),
        ...prev,
      ]);
    }
  };

  const handleCopyRfiDraft = async (draft: RfiDraft) => {
    const formatted = `Asunto: ${draft.subject}\n\n${draft.body}`;
    await copyTextToClipboard(formatted);
    const now = new Date().toISOString();

    setRfiDraftOverrides(
      rfiDrafts.map((item) =>
        item.id === draft.id ? { ...item, copiedAt: now } : item,
      ),
    );

    setAuditLog((prev) => [
      createAuditEvent(
        'RFI_COPIED',
        `Borrador RFI copiado para ${draft.supplierLabel} (${draft.supplierName})`,
        'Política Human-in-the-Loop: envío manual requerido.',
      ),
      ...prev,
    ]);
  };

  const handleExportMarkdown = () => {
    const exportEvent = createAuditEvent(
      'REPORT_EXPORTED',
      'Reporte exportado en formato Markdown (.md)',
    );
    const nextAudit = [exportEvent, ...auditLog];
    setAuditLog(nextAudit);
    const content = exportToMarkdown(evaluatedQuotes, params, rfiDrafts, nextAudit);
    triggerFileDownload(
      `rfq-evaluacion-${new Date().toISOString().slice(0, 10)}.md`,
      content,
      'text/markdown;charset=utf-8',
    );
  };

  const handleExportJson = () => {
    const exportEvent = createAuditEvent(
      'REPORT_EXPORTED',
      'Reporte estructurado exportado en formato JSON (.json)',
    );
    const nextAudit = [exportEvent, ...auditLog];
    setAuditLog(nextAudit);
    const content = exportToJson(evaluatedQuotes, params, rfiDrafts, nextAudit);
    triggerFileDownload(
      `rfq-evaluacion-${new Date().toISOString().slice(0, 10)}.json`,
      content,
      'application/json;charset=utf-8',
    );
  };

  const handleResetBaseCase = () => {
    debouncedSaverRef.current.cancelPending();
    void (async () => {
      await clearAppState();
      await initializeBaseCase('Restauración limpia al caso base (A, B, C, A2)');
    })();
  };

  if (!isReady) {
    return (
      <div className="app-shell">
        <main className="app-container">
          <div className="panel panel-body">
            Inicializando motor determinista ISO 8528...
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <main className="app-container">
        <HeaderBar
          onExportMarkdown={handleExportMarkdown}
          onExportJson={handleExportJson}
          onResetBaseCase={handleResetBaseCase}
        />

        <RfqParametersBar
          params={params}
          quotes={evaluatedQuotes}
          onParamsChange={handleParamsChange}
        />

        <QuoteInputForm
          nextDefaultLabel={nextDefaultLabel}
          isSubmitting={isSubmitting}
          batchProgress={batchProgress}
          lastNotice={lastNotice}
          onSubmitQuote={handleSubmitQuote}
          onSubmitBatch={handleSubmitBatch}
        />

        <ComparisonMatrix quotes={evaluatedQuotes} />

        <div className="split-grid">
          <RfiDraftsPanel
            drafts={rfiDrafts}
            onEditDraft={handleEditRfiDraft}
            onCopyDraft={handleCopyRfiDraft}
          />

          <AuditTrailPanel events={auditLog} />
        </div>
      </main>
    </div>
  );
}
