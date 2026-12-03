import { useState, type FormEvent } from 'react';
import { FilePlus2, Loader2 } from 'lucide-react';

interface QuoteInputFormProps {
  nextDefaultLabel: string;
  isSubmitting: boolean;
  lastNotice: { kind: 'info' | 'warn' | 'valid'; text: string } | null;
  onSubmitQuote: (label: string, rawText: string) => Promise<void>;
}

const PRESET_LABELS = [
  'Oferta D',
  'Oferta E',
  'Oferta F',
  'Reenvío / Revisión',
  'Etiqueta personalizada',
];

export function QuoteInputForm({
  nextDefaultLabel,
  isSubmitting,
  lastNotice,
  onSubmitQuote,
}: QuoteInputFormProps) {
  const [labelMode, setLabelMode] = useState<string>('auto');
  const [customLabel, setCustomLabel] = useState<string>('');
  const [rawText, setRawText] = useState<string>('');

  const resolvedLabel =
    labelMode === 'auto'
      ? nextDefaultLabel
      : labelMode === 'Etiqueta personalizada'
        ? customLabel.trim() || nextDefaultLabel
        : labelMode;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = rawText.trim();
    if (!trimmed || isSubmitting) {
      return;
    }
    await onSubmitQuote(resolvedLabel, trimmed);
    setRawText('');
    setCustomLabel('');
    setLabelMode('auto');
  };

  return (
    <section className="panel" aria-label="Ingresar nueva cotización">
      <div className="panel-header">
        <h2 className="panel-title">
          <FilePlus2 size={14} />
          Ingestión de Nueva Cotización
        </h2>
        <span className="panel-subtitle">
          Deduplicación SHA-256 previa → POST /api/extract → Fallback local determinista
        </span>
      </div>

      <form className="panel-body" onSubmit={handleSubmit}>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'minmax(200px, 260px) 1fr',
            gap: '12px',
            marginBottom: '12px',
          }}
        >
          <label className="param-field">
            <span className="param-label">Etiqueta / Referencia</span>
            <select
              className="select"
              value={labelMode}
              onChange={(e) => setLabelMode(e.target.value)}
              disabled={isSubmitting}
            >
              <option value="auto">Automática ({nextDefaultLabel})</option>
              {PRESET_LABELS.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>

          {labelMode === 'Etiqueta personalizada' ? (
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
                Se asignará la referencia <strong className="mono">{resolvedLabel}</strong> y se
                verificará su huella canónica antes de invocar extracción IA.
              </span>
            </div>
          )}
        </div>

        <label className="param-field" style={{ marginBottom: '12px' }}>
          <span className="param-label">Texto libre de cotización / correo del proveedor</span>
          <textarea
            className="textarea mono"
            rows={4}
            placeholder={
              'Ejemplo:\nProveedor: PowerCore Systems\nCotización: PC-2026-310\nPotencia: 1.300 kW COP\nPrecio: GBP 142,000\nGarantía: 24 meses\nEntrega: 9 semanas'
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
          <button
            type="submit"
            className="btn btn-primary"
            disabled={isSubmitting || rawText.trim().length === 0}
          >
            {isSubmitting ? (
              <>
                <Loader2 size={14} />
                Procesando cotización...
              </>
            ) : (
              <>
                <FilePlus2 size={14} />
                Evaluar e incorporar cotización
              </>
            )}
          </button>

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
      </form>
    </section>
  );
}
