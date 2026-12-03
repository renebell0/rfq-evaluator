import { FileJson, FilePlus2, FileText, RotateCcw } from 'lucide-react';

interface HeaderBarProps {
  onOpenNewQuote: () => void;
  onExportMarkdown: () => void;
  onExportJson: () => void;
  onResetBaseCase: () => void;
}

export function HeaderBar({
  onOpenNewQuote,
  onExportMarkdown,
  onExportJson,
  onResetBaseCase,
}: HeaderBarProps) {
  return (
    <header className="header-bar">
      <div className="header-brand">
        <span className="header-eyebrow">BACK-OFFICE FINANCIERO · NORMA ISO 8528</span>
        <h1 className="header-title">Matriz de Adjudicación Técnica y Comercial</h1>
        <p className="header-subtitle">
          Evaluador RFQ · Generadores ISO 8528 · Motor Determinista + Trazabilidad SHA-256
        </p>
      </div>

      <div className="header-actions">
        <button
          type="button"
          className="btn btn-primary"
          onClick={onOpenNewQuote}
          title="Ingresar nueva cotización individual o lote (.txt / .json)"
        >
          <FilePlus2 size={14} />
          Nueva cotización
        </button>
        <button
          type="button"
          className="btn"
          onClick={onExportMarkdown}
          title="Exportar reporte completo en Markdown (.md)"
        >
          <FileText size={14} />
          Exportar .md
        </button>
        <button
          type="button"
          className="btn"
          onClick={onExportJson}
          title="Exportar datos estructurados y auditoría en JSON (.json)"
        >
          <FileJson size={14} />
          Exportar .json
        </button>
        <button
          type="button"
          className="btn btn-subtle"
          onClick={onResetBaseCase}
          title="Reiniciar base de datos (versión limpia o caso base de ejemplo)"
        >
          <RotateCcw size={14} />
          Reiniciar base de datos
        </button>
      </div>
    </header>
  );
}
