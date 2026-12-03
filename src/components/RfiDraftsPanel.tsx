import { useState } from 'react';
import { Check, Copy, Lock, MailWarning } from 'lucide-react';
import type { RfiDraft } from '../domain/types.ts';

interface RfiDraftsPanelProps {
  drafts: RfiDraft[];
  onEditDraft: (draftId: string, field: 'subject' | 'body', value: string) => void;
  onCopyDraft: (draft: RfiDraft) => Promise<void>;
}

export function RfiDraftsPanel({
  drafts,
  onEditDraft,
  onCopyDraft,
}: RfiDraftsPanelProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);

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
        <span className="panel-subtitle">
          {drafts.length} {drafts.length === 1 ? 'borrador activo' : 'borradores activos'}
        </span>
      </div>

      <div className="panel-body">
        {drafts.length === 0 ? (
          <div className="notice-bar">
            No se requieren solicitudes de aclaración (RFI) para las ofertas actuales.
          </div>
        ) : (
          <div className="rfi-list">
            {drafts.map((draft) => (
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
    </section>
  );
}
