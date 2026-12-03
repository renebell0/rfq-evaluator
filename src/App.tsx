import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AuditTrailPanel } from './components/AuditTrailPanel.tsx';
import { ComparisonMatrix } from './components/ComparisonMatrix.tsx';
import { ConfirmDialog } from './components/ConfirmDialog.tsx';
import { HeaderBar } from './components/HeaderBar.tsx';
import {
  QuoteInputForm,
  type BatchInputItem,
} from './components/QuoteInputForm.tsx';
import { RfiDraftsPanel } from './components/RfiDraftsPanel.tsx';
import {
  RfqParametersBar,
  type FxStatus,
} from './components/RfqParametersBar.tsx';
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

interface FxApiResponse {
  ok?: boolean;
  source?: string;
  eurToUsdRate?: number | null;
  gbpToUsdRate?: number | null;
  date?: string | null;
  error?: string;
}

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
  const [quoteModalOpen, setQuoteModalOpen] = useState(false);
  const [exportConfirmMode, setExportConfirmMode] = useState<'MD' | 'JSON' | null>(null);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const [resetMode, setResetMode] = useState<'CLEAN' | 'BASE_CASE'>('CLEAN');
  const [fxStatus, setFxStatus] = useState<FxStatus>('MANUAL');
  const [fxSourceDate, setFxSourceDate] = useState<string | null>(null);
  const [fxSyncing, setFxSyncing] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{
    processed: number;
    total: number;
  } | null>(null);
  const [lastNotice, setLastNotice] = useState<{
    kind: 'info' | 'warn' | 'valid';
    text: string;
  } | null>(null);

  const debouncedSaverRef = useRef(createDebouncedStateSaver(300));

  const syncFxRates = useCallback(async () => {
    setFxSyncing(true);
    const controller = new AbortController();
    const timeoutId = globalThis.setTimeout(() => controller.abort(), 6000);

    try {
      const response = await fetch('/api/fx', {
        method: 'GET',
        signal: controller.signal,
      });

      if (!response.ok) {
        setFxStatus('ERROR');
        setFxSourceDate(null);
        return;
      }

      const data = (await response.json()) as FxApiResponse;
      if (
        data.ok === true &&
        typeof data.eurToUsdRate === 'number' &&
        Number.isFinite(data.eurToUsdRate) &&
        data.eurToUsdRate > 0 &&
        typeof data.gbpToUsdRate === 'number' &&
        Number.isFinite(data.gbpToUsdRate) &&
        data.gbpToUsdRate > 0
      ) {
        const nextEur = data.eurToUsdRate;
        const nextGbp = data.gbpToUsdRate;
        const dateStr = data.date ?? new Date().toISOString().slice(0, 10);
        const sourceLabel = data.source ?? 'BCE / Frankfurter';

        setParams((prev) => ({
          ...prev,
          eurToUsdRate: nextEur,
          gbpToUsdRate: nextGbp,
        }));
        setFxStatus('LIVE');
        setFxSourceDate(dateStr);
        setAuditLog((prev) => [
          createAuditEvent(
            'PARAMS_UPDATED',
            `Tasas FX sincronizadas (${sourceLabel} · ${dateStr}): EUR/USD ${nextEur.toFixed(4)}, GBP/USD ${nextGbp.toFixed(4)}`,
          ),
          ...prev,
        ]);
      } else {
        setFxStatus('ERROR');
        setFxSourceDate(null);
      }
    } catch {
      setFxStatus('ERROR');
      setFxSourceDate(null);
    } finally {
      globalThis.clearTimeout(timeoutId);
      setFxSyncing(false);
    }
  }, []);

  const initializeBaseCase = useCallback(
    async (reasonLabel: string, shouldSyncFx: boolean) => {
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

      if (shouldSyncFx) {
        void syncFxRates();
      }
    },
    [syncFxRates],
  );

  const initializeCleanWorkspace = useCallback(
    async (reasonLabel: string, shouldSyncFx: boolean) => {
      const initialAudit = [
        createAuditEvent(
          'BASE_LOADED',
          reasonLabel,
          'Base de datos limpia (0 cotizaciones).',
        ),
      ];

      setRecords([]);
      setParams(DEFAULT_RFQ_PARAMETERS);
      setRfiDraftOverrides([]);
      setAuditLog(initialAudit);
      setLastNotice(null);
      setIsReady(true);

      if (shouldSyncFx) {
        void syncFxRates();
      }
    },
    [syncFxRates],
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const persisted = await loadAppState();
      if (cancelled) {
        return;
      }
      if (persisted) {
        setRecords(persisted.records);
        setParams(persisted.params);
        setRfiDraftOverrides(persisted.rfiDrafts);
        setAuditLog(persisted.auditLog);
        setIsReady(true);

        const hasRecentManualOverride = persisted.auditLog.some(
          (evt) =>
            evt.type === 'PARAMS_UPDATED' &&
            evt.summary.includes('Parámetros actualizados manualmente'),
        );
        if (!hasRecentManualOverride) {
          void syncFxRates();
        } else {
          setFxStatus('MANUAL');
        }
        return;
      }
      await initializeBaseCase('Carga inicial del caso base (A, B, C, A2)', true);
    })();

    return () => {
      cancelled = true;
      debouncedSaverRef.current.cancelPending();
    };
  }, [initializeBaseCase, syncFxRates]);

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
    setFxStatus('MANUAL');
    setFxSourceDate(null);
    setAuditLog((prev) => [
      createAuditEvent(
        'PARAMS_UPDATED',
        `Parámetros actualizados manualmente: mín ${nextParams.minPowerKw} kW COP, EUR/USD ${nextParams.eurToUsdRate}, GBP/USD ${nextParams.gbpToUsdRate}`,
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
        const isFieldsDuplicate = result.duplicateKind === 'FIELDS';
        setAuditLog((prev) => [
          createAuditEvent(
            'DUPLICATE_DETECTED',
            isFieldsDuplicate
              ? `${label} excluida como duplicado por campos de ${result.duplicateOfLabel ?? 'oferta previa'} (reenvío)`
              : `${label} excluida como duplicado de ${result.duplicateOfLabel ?? 'oferta previa'}`,
            isFieldsDuplicate
              ? (result.fallbackReason ??
                'Campos extraídos coincidentes con la oferta original')
              : `SHA-256 ${result.canonicalHash.slice(0, 16)}… · Sin llamada a IA`,
          ),
          ...prev,
        ]);
        setLastNotice({
          kind: 'warn',
          text: isFieldsDuplicate
            ? `Duplicado detectado: ${label} repite los campos extraídos de ${result.duplicateOfLabel ?? 'una oferta previa'} (reenvío con texto modificado); excluida del ranking.`
            : `Duplicado detectado: ${label} coincide exactamente con ${result.duplicateOfLabel ?? 'una oferta previa'} (excluida del ranking, $0 IA).`,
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
            summary.fieldsDuplicateCount > 0
              ? `${summary.duplicateCount - summary.fieldsDuplicateCount} por huella de texto · ${summary.fieldsDuplicateCount} por campos (reenvíos)`
              : undefined,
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

  const handleConfirmExport = () => {
    const mode = exportConfirmMode;
    setExportConfirmMode(null);
    if (mode === 'MD') {
      handleExportMarkdown();
      setLastNotice({
        kind: 'valid',
        text: `Reporte Markdown (.md) descargado (${evaluatedQuotes.length} cotizaciones) y registrado en auditoría.`,
      });
    } else if (mode === 'JSON') {
      handleExportJson();
      setLastNotice({
        kind: 'valid',
        text: `Respaldo técnico JSON (.json) descargado (${evaluatedQuotes.length} cotizaciones) y registrado en auditoría.`,
      });
    }
  };

  const handleConfirmReset = () => {
    const selectedMode = resetMode;
    setResetConfirmOpen(false);
    debouncedSaverRef.current.cancelPending();
    void (async () => {
      await clearAppState();
      if (selectedMode === 'CLEAN') {
        await initializeCleanWorkspace(
          'Reinicio a versión limpia (0 cotizaciones)',
          true,
        );
      } else {
        await initializeBaseCase(
          'Restauración al caso base de ejemplo (A, B, C, A2)',
          true,
        );
      }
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
          onOpenNewQuote={() => setQuoteModalOpen(true)}
          onExportMarkdown={() => setExportConfirmMode('MD')}
          onExportJson={() => setExportConfirmMode('JSON')}
          onResetBaseCase={() => setResetConfirmOpen(true)}
        />

        {lastNotice && (
          <div
            className={`notice-bar ${
              lastNotice.kind === 'warn'
                ? 'notice-bar-warn'
                : lastNotice.kind === 'valid'
                  ? 'notice-bar-valid'
                  : ''
            }`}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
            }}
            role="status"
          >
            <span>{lastNotice.text}</span>
            <button
              type="button"
              className="btn-link"
              onClick={() => setLastNotice(null)}
            >
              Ocultar
            </button>
          </div>
        )}

        <RfqParametersBar
          params={params}
          quotes={evaluatedQuotes}
          fxStatus={fxStatus}
          fxSourceDate={fxSourceDate}
          fxSyncing={fxSyncing}
          onSyncFx={syncFxRates}
          onParamsChange={handleParamsChange}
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

      {quoteModalOpen && (
        <div
          className="modal-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isSubmitting) {
              setQuoteModalOpen(false);
            }
          }}
        >
          <QuoteInputForm
            nextDefaultLabel={nextDefaultLabel}
            isSubmitting={isSubmitting}
            batchProgress={batchProgress}
            lastNotice={lastNotice}
            onSubmitQuote={handleSubmitQuote}
            onSubmitBatch={handleSubmitBatch}
            onClose={() => {
              if (!isSubmitting) {
                setQuoteModalOpen(false);
              }
            }}
          />
        </div>
      )}

      <ConfirmDialog
        open={exportConfirmMode !== null}
        title={
          exportConfirmMode === 'MD'
            ? 'Confirmar exportación Markdown (.md)'
            : 'Confirmar exportación técnica JSON (.json)'
        }
        description={
          exportConfirmMode === 'MD'
            ? `Se generará y descargará un reporte gerencial en Markdown con ${evaluatedQuotes.length} cotizaciones evaluadas, ${rfiDrafts.length} borradores RFI y ${auditLog.length} eventos de auditoría.`
            : `Se generará y descargará un archivo JSON estructurado con ${evaluatedQuotes.length} cotizaciones (incluyendo sourceExcerpt y huellas SHA-256), ${rfiDrafts.length} borradores RFI y ${auditLog.length} eventos de auditoría.`
        }
        confirmLabel={
          exportConfirmMode === 'MD'
            ? 'Sí, exportar .md'
            : 'Sí, exportar .json'
        }
        cancelLabel="Cancelar"
        onConfirm={handleConfirmExport}
        onCancel={() => setExportConfirmMode(null)}
      />

      <ConfirmDialog
        open={resetConfirmOpen}
        title="Reiniciar base de datos"
        description="¡Atención! Esta acción eliminará permanentemente todas las cotizaciones ingresadas, ediciones de parámetros, borradores RFI y la bitácora de auditoría almacenada en IndexedDB sin posibilidad de recuperación."
        confirmLabel={
          resetMode === 'CLEAN'
            ? 'Sí, iniciar versión limpia'
            : 'Sí, cargar caso base'
        }
        cancelLabel="Cancelar"
        onConfirm={handleConfirmReset}
        onCancel={() => setResetConfirmOpen(false)}
      >
        <div className="reset-options" role="radiogroup" aria-label="Modo de reinicio">
          <label
            className={`reset-option-card ${resetMode === 'CLEAN' ? 'active' : ''}`}
          >
            <input
              type="radio"
              name="reset-mode"
              value="CLEAN"
              checked={resetMode === 'CLEAN'}
              onChange={() => setResetMode('CLEAN')}
            />
            <div>
              <div className="reset-option-title">
                Versión limpia (0 cotizaciones)
              </div>
              <div className="reset-option-desc">
                Inicia una licitación real desde cero sin datos de demostración.
              </div>
            </div>
          </label>

          <label
            className={`reset-option-card ${resetMode === 'BASE_CASE' ? 'active' : ''}`}
          >
            <input
              type="radio"
              name="reset-mode"
              value="BASE_CASE"
              checked={resetMode === 'BASE_CASE'}
              onChange={() => setResetMode('BASE_CASE')}
            />
            <div>
              <div className="reset-option-title">
                Caso base de ejemplo (A, B, C, A2)
              </div>
              <div className="reset-option-desc">
                Carga las 4 cotizaciones de prueba ISO 8528 para demostración.
              </div>
            </div>
          </label>
        </div>
      </ConfirmDialog>
    </div>
  );
}
