import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Lock,
  MailWarning,
  Search,
} from 'lucide-react';
import type { RfiDraft } from '../domain/types.ts';

interface RfiDraftsPanelProps {
  drafts: RfiDraft[];
  onEditDraft: (draftId: string, field: 'subject' | 'body', value: string) => void;
  onCopyDraft: (draft: RfiDraft) => Promise<void>;
}

const RFI_PAGE_SIZE_OPTIONS = [10, 25, 50] as const;

export function RfiDraftsPanel({
  drafts,
  onEditDraft,
  onCopyDraft,
}: RfiDraftsPanelProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [page, setPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(10);

  const filteredDrafts = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) {
      return drafts;
    }
    return drafts.filter(
      (draft) =>
        draft.supplierName.toLowerCase().includes(query) ||
        draft.supplierLabel.toLowerCase().includes(query) ||
        draft.subject.toLowerCase().includes(query),
    );
  }, [drafts, searchQuery]);

  const totalCount = filteredDrafts.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));

  useEffect(() => {
    setPage(1);
  }, [searchQuery, drafts.length, pageSize]);

  const safePage = Math.min(page, totalPages);
  const startIndex = (safePage - 1) * pageSize;
  const endIndex = Math.min(startIndex + pageSize, totalCount);
  const visibleDrafts = filteredDrafts.slice(startIndex, endIndex);

  const handleCopy = async (draft: RfiDraft) => {
    await onCopyDraft(draft);
    setCopiedId(draft.id);
    globalThis.setTimeout(() => {
      setCopiedId((current) => (current === draft.id ? null : current));
    }, 2000);
  };

  return (
    <section className="panel" aria-label="Borradores RFI Human-in-the-Loop">
      <div className="panel-header">
        <h2 className="panel-title">
          <MailWarning size={14} />
          Borradores RFI (Human-in-the-Loop)
        </h2>
        <span className="panel-subtitle mono-tabular">
          {drafts.length} {drafts.length === 1 ? 'borrador activo' : 'borradores activos'}
        </span>
      </div>

      {drafts.length > 0 && (
        <div className="filter-toolbar">
          <div className="filter-search-wrap" style={{ maxWidth: '100%' }}>
            <Search size={14} className="filter-search-icon" />
            <input
              type="search"
              className="input filter-search-input"
              placeholder="Buscar borrador RFI por proveedor o etiqueta..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label="Buscar borradores RFI"
            />
          </div>
        </div>
      )}

      <div className="panel-body">
        {drafts.length === 0 ? (
          <div className="notice-bar">
            No se requieren solicitudes de aclaración (RFI) para las ofertas actuales.
          </div>
        ) : visibleDrafts.length === 0 ? (
          <div className="notice-bar">
            Ningún borrador RFI coincide con "{searchQuery}".
          </div>
        ) : (
          <div className="rfi-list">
            {visibleDrafts.map((draft) => (
              <article key={draft.id} className="rfi-card">
                <div className="rfi-card-header">
                  <div>
                    <strong style={{ fontSize: '13px', color: '#0f172a' }}>
                      {draft.supplierLabel}
                    </strong>
                    <span
                      style={{
                        marginLeft: '8px',
                        fontSize: '12px',
                        color: '#475569',
                      }}
                    >
                      {draft.supplierName}
                    </span>
                  </div>
                  <span className="status-badge status-valid-gaps">
                    {draft.gaps.length} {draft.gaps.length === 1 ? 'faltante' : 'faltantes'}
                  </span>
                </div>

                <div className="rfi-card-body">
                  <label className="param-field">
                    <span className="param-label">Asunto</span>
                    <input
                      type="text"
                      className="input"
                      value={draft.subject}
                      onChange={(e) => onEditDraft(draft.id, 'subject', e.target.value)}
                    />
                  </label>

                  <label className="param-field">
                    <span className="param-label">Cuerpo del correo (editable)</span>
                    <textarea
                      className="textarea"
                      rows={6}
                      value={draft.body}
                      onChange={(e) => onEditDraft(draft.id, 'body', e.target.value)}
                    />
                  </label>

                  <div className="rfi-card-actions">
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => void handleCopy(draft)}
                      >
                        {copiedId === draft.id ? (
                          <>
                            <Check size={14} />
                            Copiado y registrado
                          </>
                        ) : (
                          <>
                            <Copy size={14} />
                            Copiar borrador y registrar
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        className="btn"
                        disabled
                        aria-disabled="true"
                        title="Envío automático bloqueado: política Human-in-the-Loop"
                      >
                        <Lock size={13} />
                        Enviar correo
                      </button>
                    </div>

                    {draft.copiedAt && (
                      <span className="audit-time">
                        Última copia: {draft.copiedAt}
                      </span>
                    )}
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>

      {totalCount > 0 && (totalCount > 10 || pageSize !== 10) && (
        <div className="pagination-bar">
          <span className="mono-tabular">
            Mostrando {startIndex + 1}–{endIndex} de {totalCount}
          </span>
          <div className="pagination-controls">
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                fontSize: '12px',
                color: '#475569',
              }}
            >
              <span>Ver:</span>
              <select
                className="select"
                style={{ padding: '4px 8px', fontSize: '12px' }}
                value={pageSize}
                onChange={(e) => setPageSize(Number(e.target.value))}
                aria-label="Borradores RFI por página"
              >
                {RFI_PAGE_SIZE_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="btn"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              <ChevronLeft size={14} />
              Anterior
            </button>
            <span className="mono-tabular">
              {safePage} / {totalPages}
            </span>
            <button
              type="button"
              className="btn"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              Siguiente
              <ChevronRight size={14} />
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
