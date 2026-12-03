import { useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { FilePlus2, Loader2, Sparkles, Upload, X } from 'lucide-react';

export interface BatchInputItem {
  label?: string;
  rawText: string;
}

interface QuoteInputFormProps {
  nextDefaultLabel: string;
  isSubmitting: boolean;
  batchProgress: { processed: number; total: number } | null;
  lastNotice: { kind: 'info' | 'warn' | 'valid'; text: string } | null;
  onSubmitQuote: (label: string, rawText: string) => Promise<void>;
  onSubmitBatch: (items: BatchInputItem[], sourceDescription: string) => Promise<void>;
  onClose?: () => void;
}

const SAMPLE_QUOTE_TEXT = `Proveedor: PowerCore Systems
Cotización: PC-2026-310
Potencia: 1.300 kW COP (ISO 8528)
Precio: GBP 142,000
Garantía: 24 meses
Entrega: 9 semanas`;

const PRESET_LABELS = [
  'Oferta D',
  'Oferta E',
  'Oferta F',
  'Reenvío / Revisión',
  'Etiqueta personalizada',
];

function splitMultiQuoteText(text: string): string[] {
  return text
    .split(/\r?\n\s*---+\s*\r?\n/g)
    .map((chunk) => chunk.trim())
    .filter((chunk) => chunk.length > 0);
}

function parseJsonBatch(content: string): BatchInputItem[] {
  const parsed = JSON.parse(content) as unknown;
  if (!Array.isArray(parsed)) {
    throw new Error('El archivo JSON debe ser un arreglo de textos o de objetos { label, rawText }.');
  }
  const items: BatchInputItem[] = [];
  for (const entry of parsed) {
    if (typeof entry === 'string' && entry.trim().length > 0) {
      items.push({ rawText: entry.trim() });
    } else if (entry && typeof entry === 'object') {
      const obj = entry as { label?: unknown; rawText?: unknown; text?: unknown };
      const raw =
        typeof obj.rawText === 'string'
          ? obj.rawText
          : typeof obj.text === 'string'
            ? obj.text
            : '';
      if (raw.trim().length > 0) {
        items.push({
          label: typeof obj.label === 'string' ? obj.label.trim() : undefined,
          rawText: raw.trim(),
        });
      }
    }
  }
  return items;
}

export function QuoteInputForm({
  nextDefaultLabel,
  isSubmitting,
  batchProgress,
  lastNotice,
  onSubmitQuote,
  onSubmitBatch,
  onClose,
}: QuoteInputFormProps) {
  const [labelMode, setLabelMode] = useState<string>('auto');
  const [customLabel, setCustomLabel] = useState<string>('');
  const [rawText, setRawText] = useState<string>('');
  const [fileError, setFileError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const resolvedLabel =
    labelMode === 'auto'
      ? nextDefaultLabel
      : labelMode === 'Etiqueta personalizada'
        ? customLabel.trim() || nextDefaultLabel
        : labelMode;

  const detectedChunks = splitMultiQuoteText(rawText);
  const isMultiPaste = detectedChunks.length > 1;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFileError(null);
    const trimmed = rawText.trim();
    if (!trimmed || isSubmitting) {
      return;
    }

    if (isMultiPaste) {
      await onSubmitBatch(
        detectedChunks.map((chunk) => ({ rawText: chunk })),
        `Pegado múltiple (${detectedChunks.length} cotizaciones)`,
      );
    } else {
      await onSubmitQuote(resolvedLabel, trimmed);
    }

    setRawText('');
    setCustomLabel('');
    setLabelMode('auto');
    onClose?.();
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    setFileError(null);
    const file = e.target.files?.[0];
    if (!file) {
      return;
    }
    try {
      const content = await file.text();
      if (file.name.toLowerCase().endsWith('.json')) {
        const items = parseJsonBatch(content);
        if (items.length === 0) {
          setFileError('El archivo JSON no contiene cotizaciones válidas.');
          return;
        }
        await onSubmitBatch(items, `Archivo ${file.name} (${items.length} ítems)`);
      } else {
        const chunks = splitMultiQuoteText(content);
        if (chunks.length === 0) {
          setFileError('El archivo de texto está vacío.');
          return;
        }
        await onSubmitBatch(
          chunks.map((chunk) => ({ rawText: chunk })),
          `Archivo ${file.name} (${chunks.length} ítems)`,
        );
      }
      onClose?.();
    } catch (err) {
      setFileError(
        err instanceof Error
          ? err.message
          : 'No se pudo leer o parsear el archivo seleccionado.',
      );
    } finally {
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const progressPct =
    batchProgress && batchProgress.total > 0
      ? Math.round((batchProgress.processed / batchProgress.total) * 100)
      : 0;

  return (
    <section
      className={onClose ? 'modal-card modal-card-wide' : 'panel'}
      aria-label="Ingresar nueva cotización"
    >
      <div className="panel-header">
        <div>
          <h2 className="panel-title">
            <FilePlus2 size={14} />
            Nueva Cotización / Carga en Lote
          </h2>
          <span className="panel-subtitle">
            Pega un correo o cotización, separa múltiples con --- o importa .txt / .json
          </span>
        </div>
        {onClose && (
          <button
            type="button"
            className="modal-close"
            onClick={onClose}
            aria-label="Cerrar"
          >
            <X size={16} />
          </button>
        )}
      </div>

      <form className="panel-body" onSubmit={handleSubmit}>
        <div className="ingest-top-grid">
          <label className="param-field">
            <span className="param-label">Etiqueta / Referencia</span>
            <select
              className="select"
              value={labelMode}
              onChange={(e) => setLabelMode(e.target.value)}
              disabled={isSubmitting || isMultiPaste}
            >
              <option value="auto">Automática ({nextDefaultLabel})</option>
              {PRESET_LABELS.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>

          {labelMode === 'Etiqueta personalizada' && !isMultiPaste ? (
            <label className="param-field">
              <span className="param-label">Nombre de etiqueta</span>
              <input
                type="text"
                className="input"
                placeholder="Ej. Oferta D - Siemens Energy"
                value={customLabel}
                onChange={(e) => setCustomLabel(e.target.value)}
                disabled={isSubmitting}
              />
            </label>
          ) : (
            <div className="param-field" style={{ justifyContent: 'flex-end' }}>
              <span className="param-hint">
                {isMultiPaste ? (
                  <>
                    Detectadas <strong className="mono">{detectedChunks.length}</strong>{' '}
                    cotizaciones separadas por <code className="mono">---</code> (se procesarán
                    en lote por lotes de 50).
                  </>
                ) : (
                  <>
                    Se asignará la referencia <strong className="mono">{resolvedLabel}</strong> y
                    se verificará su huella canónica antes de invocar extracción IA.
                  </>
                )}
              </span>
            </div>
          )}
        </div>

        <label className="param-field" style={{ marginBottom: '14px' }}>
          <div className="textarea-label-row">
            <span className="param-label">
              Texto de cotización o correo (usa --- en línea aparte para múltiples ofertas)
            </span>
            <button
              type="button"
              className="btn-link"
              disabled={isSubmitting}
              onClick={() => setRawText(SAMPLE_QUOTE_TEXT)}
            >
              <Sparkles size={12} />
              Cargar ejemplo
            </button>
          </div>
          <textarea
            className="textarea-modern"
            rows={7}
            placeholder={
              'Pega aquí el correo o texto libre del proveedor...\n\nEjemplo:\nProveedor: PowerCore Systems · Cotización: PC-2026-310\nPotencia: 1.300 kW COP · Precio: GBP 142,000 · Garantía: 24 meses · Entrega: 9 semanas'
            }
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            disabled={isSubmitting}
          />
        </label>

        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={isSubmitting || rawText.trim().length === 0}
            >
              {isSubmitting ? (
                <>
                  <Loader2 size={14} />
                  Procesando...
                </>
              ) : isMultiPaste ? (
                <>
                  <FilePlus2 size={14} />
                  Evaluar lote ({detectedChunks.length} ofertas)
                </>
              ) : (
                <>
                  <FilePlus2 size={14} />
                  Evaluar e incorporar cotización
                </>
              )}
            </button>

            <input
              ref={fileInputRef}
              type="file"
              accept=".txt,.json,text/plain,application/json"
              style={{ display: 'none' }}
              onChange={(e) => void handleFileChange(e)}
              disabled={isSubmitting}
            />
            <button
              type="button"
              className="btn"
              disabled={isSubmitting}
              onClick={() => fileInputRef.current?.click()}
              title="Importar lote desde archivo .txt (separado por ---) o .json (array)"
            >
              <Upload size={14} />
              Importar .txt / .json
            </button>
          </div>

          {lastNotice && (
            <div
              className={`notice-bar ${
                lastNotice.kind === 'warn'
                  ? 'notice-bar-warn'
                  : lastNotice.kind === 'valid'
                    ? 'notice-bar-valid'
                    : ''
              }`}
              role="status"
            >
              {lastNotice.text}
            </div>
          )}
        </div>

        {fileError && (
          <div className="notice-bar notice-bar-warn" style={{ marginTop: '10px' }} role="alert">
            {fileError}
          </div>
        )}

        {batchProgress && (
          <div className="batch-progress-wrap" aria-live="polite">
            <div className="batch-progress-meta mono-tabular">
              <span>Procesando lote con deduplicación O(1) SHA-256...</span>
              <span>
                {batchProgress.processed} / {batchProgress.total} ({progressPct}%)
              </span>
            </div>
            <div className="batch-progress-track">
              <div
                className="batch-progress-fill"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>
        )}
      </form>
    </section>
  );
}
