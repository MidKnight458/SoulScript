import {
  Download,
  FileScan,
  Menu,
  PenTool,
  Settings,
  Sparkles,
  UserCheck,
} from 'lucide-react'
import type { AuthState } from '../types/studio'

interface HeaderBarProps {
  familyName: string
  coveredChars: number
  totalChars: number
  drawnGlyphs: number
  compiling: boolean
  hasCompiledFont: boolean
  auth: AuthState
  onOpenGlyphDrawer: () => void
  onOpenPaperScanner: () => void
  onCompile: () => void
  onOpenExport: () => void
  onOpenSettings: () => void
}

export function HeaderBar({
  familyName,
  coveredChars,
  totalChars,
  drawnGlyphs,
  compiling,
  hasCompiledFont,
  auth,
  onOpenGlyphDrawer,
  onOpenPaperScanner,
  onCompile,
  onOpenExport,
  onOpenSettings,
}: HeaderBarProps) {
  return (
    <header className="studio-header">
      <div className="header-start">
        <button
          type="button"
          className="btn btn-ghost drawer-trigger"
          onClick={onOpenGlyphDrawer}
          aria-label="Abrir mapa de caracteres"
          aria-controls="glyph-drawer"
        >
          <Menu size={20} aria-hidden="true" />
        </button>

        <div className="brand-lockup">
          <span className="brand-mark" aria-hidden="true">
            <PenTool size={18} />
          </span>
          <div className="brand-copy">
            <h1 className="brand-title">SoulScript</h1>
            <span className="brand-subtitle">
              {!familyName.trim() || familyName.trim() === 'SoulScript'
                ? 'Estudio Tipográfico'
                : familyName}
            </span>
          </div>
        </div>

        <div className="header-progress" aria-label={`Progreso: ${coveredChars} de ${totalChars} caracteres`}>
          <span className="progress-count">
            <strong>{coveredChars}</strong>/{totalChars}
          </span>
          <span className="progress-meta">glifos: {drawnGlyphs}</span>
        </div>
      </div>

      <nav className="header-actions" aria-label="Acciones del estudio">
        <button
          type="button"
          className="btn btn-secondary"
          onClick={onOpenPaperScanner}
        >
          <FileScan size={17} aria-hidden="true" />
          <span className="btn-label-desktop">Modo Papel</span>
        </button>

        <button
          type="button"
          className="btn btn-primary"
          onClick={onCompile}
          disabled={drawnGlyphs === 0 || compiling}
        >
          <Sparkles size={17} aria-hidden="true" />
          <span>{compiling ? 'Compilando…' : 'Compilar'}</span>
        </button>

        <button
          type="button"
          className="btn btn-accent"
          onClick={onOpenExport}
        >
          <Download size={17} aria-hidden="true" />
          <span className="btn-label-desktop">{hasCompiledFont ? 'Descargar' : 'Exportar'}</span>
        </button>

        <button
          type="button"
          className="btn btn-ghost"
          onClick={onOpenSettings}
          aria-label={auth.authenticated && auth.user ? `Ajustes y cuenta (${auth.user.display_name})` : 'Ajustes del estudio'}
        >
          {auth.authenticated ? (
            <UserCheck size={18} aria-hidden="true" />
          ) : (
            <Settings size={18} aria-hidden="true" />
          )}
          <span className="visually-hidden">Ajustes</span>
        </button>
      </nav>
    </header>
  )
}
