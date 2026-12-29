import { useEffect, useRef } from 'react'
import { Download, FileJson, Sparkles, Upload, X } from 'lucide-react'
import type { CompileFontResponse, FontFormat, FontSettings } from '../types/studio'

interface ExportModalProps {
  open: boolean
  settings: FontSettings
  compiled: CompileFontResponse | null
  compiling: boolean
  drawnGlyphs: number
  onUpdateSettings: (next: FontSettings) => void
  onCompile: () => Promise<void>
  onDownloadFormat: (format: FontFormat) => void
  onExportJson: () => void
  onImportJsonFile: (file: File) => void
  onClose: () => void
}

const FORMAT_INFO: Array<{ id: FontFormat; label: string; desc: string }> = [
  { id: 'otf', label: '.OTF (OpenType)', desc: 'Ideal para diseño, macOS, Windows y Linux' },
  { id: 'ttf', label: '.TTF (TrueType)', desc: 'Máxima compatibilidad con Office y Android' },
  { id: 'woff2', label: '.WOFF2 (Web)', desc: 'Comprimida y lista para sitios web (@font-face)' },
]

export function ExportModal({
  open,
  settings,
  compiled,
  compiling,
  drawnGlyphs,
  onUpdateSettings,
  onCompile,
  onDownloadFormat,
  onExportJson,
  onImportJsonFile,
  onClose,
}: ExportModalProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const importInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open && !dialog.open) dialog.showModal()
    else if (!open && dialog.open) dialog.close()
  }, [open])

  const toggleFormat = (fmt: FontFormat) => {
    const exists = settings.formats.includes(fmt)
    if (exists && settings.formats.length === 1) return
    const nextFormats = exists
      ? settings.formats.filter((f) => f !== fmt)
      : [...settings.formats, fmt]
    onUpdateSettings({ ...settings, formats: nextFormats })
  }

  return (
    <dialog
      ref={dialogRef}
      className="studio-dialog studio-dialog-wide"
      aria-labelledby="export-dialog-title"
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose()
      }}
    >
      <div className="dialog-header">
        <div className="dialog-title-group">
          <Download size={20} aria-hidden="true" />
          <h2 id="export-dialog-title">Compilar y Exportar Tipografía</h2>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Cerrar ventana">
          <X size={18} aria-hidden="true" />
        </button>
      </div>

      <div className="dialog-body">
        <div className="export-grid">
          <section className="step-card">
            <h3>Metadatos y métricas</h3>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="font-family-input">Nombre de la tipografía</label>
                <input
                  id="font-family-input"
                  type="text"
                  maxLength={40}
                  value={settings.familyName}
                  onChange={(e) => onUpdateSettings({ ...settings, familyName: e.target.value })}
                  placeholder="SoulScript"
                />
              </div>

              <div className="field">
                <label htmlFor="font-designer-input">Autor / Diseñador (opcional)</label>
                <input
                  id="font-designer-input"
                  type="text"
                  maxLength={60}
                  value={settings.designer}
                  onChange={(e) => onUpdateSettings({ ...settings, designer: e.target.value })}
                  placeholder="Tu nombre"
                />
              </div>

              <div className="field">
                <label htmlFor="export-tracking">
                  Margen lateral (tracking): <strong>{settings.letterSpacing} u</strong>
                </label>
                <input
                  id="export-tracking"
                  type="range"
                  min={15}
                  max={140}
                  value={settings.letterSpacing}
                  onChange={(e) =>
                    onUpdateSettings({ ...settings, letterSpacing: Number(e.target.value) })
                  }
                />
              </div>

              <div className="field">
                <label htmlFor="export-space-width">
                  Ancho del espacio: <strong>{settings.spaceWidth} u</strong>
                </label>
                <input
                  id="export-space-width"
                  type="range"
                  min={180}
                  max={600}
                  step={10}
                  value={settings.spaceWidth}
                  onChange={(e) =>
                    onUpdateSettings({ ...settings, spaceWidth: Number(e.target.value) })
                  }
                />
              </div>

              <div className="field">
                <label htmlFor="export-smoothing">
                  Suavizado de curvas Bézier: <strong>{Math.round(settings.smoothing * 100)}%</strong>
                </label>
                <input
                  id="export-smoothing"
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={settings.smoothing}
                  onChange={(e) =>
                    onUpdateSettings({ ...settings, smoothing: Number(e.target.value) })
                  }
                />
              </div>

              <div className="field">
                <label htmlFor="export-size-scale">
                  Escala de tamaño: <strong>{Math.round(settings.sizeScale * 100)}%</strong>
                </label>
                <input
                  id="export-size-scale"
                  type="range"
                  min={0.75}
                  max={1.4}
                  step={0.05}
                  value={settings.sizeScale}
                  onChange={(e) =>
                    onUpdateSettings({ ...settings, sizeScale: Number(e.target.value) })
                  }
                />
              </div>
            </div>

            <label className="toggle-row" htmlFor="export-calt-toggle">
              <input
                id="export-calt-toggle"
                type="checkbox"
                checked={settings.enableCalt}
                onChange={(e) =>
                  onUpdateSettings({ ...settings, enableCalt: e.target.checked })
                }
              />
              <span>Activar alternancia orgánica OpenType (<code>calt</code>)</span>
            </label>
          </section>

          <section className="step-card">
            <h3>Formatos de salida</h3>
            <div className="format-list">
              {FORMAT_INFO.map((fmt) => {
                const checked = settings.formats.includes(fmt.id)
                const artifact = compiled?.artifacts[fmt.id]
                return (
                  <div key={fmt.id} className="format-item">
                    <label className="format-check">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleFormat(fmt.id)}
                      />
                      <span>
                        <strong>{fmt.label}</strong>
                        <small>{fmt.desc}</small>
                      </span>
                    </label>
                    {artifact && (
                      <button
                        type="button"
                        className="btn btn-accent btn-sm"
                        onClick={() => onDownloadFormat(fmt.id)}
                      >
                        <Download size={14} aria-hidden="true" />
                        <span>{(artifact.size_bytes / 1024).toFixed(1)} KB</span>
                      </button>
                    )}
                  </div>
                )
              })}
            </div>

            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void onCompile()}
              disabled={drawnGlyphs === 0 || compiling}
            >
              <Sparkles size={16} aria-hidden="true" />
              <span>
                {compiling
                  ? 'Compilando curvas Bézier…'
                  : compiled
                    ? 'Recompilar con estos ajustes'
                    : 'Compilar tipografía'}
              </span>
            </button>

            <details className="install-guide">
              <summary>¿Cómo instalo mi fuente descargada?</summary>
              <ol>
                <li><strong>Windows / macOS / Linux:</strong> haz doble clic en el archivo <code>.otf</code> o <code>.ttf</code> y pulsa <strong>Instalar</strong>.</li>
                <li><strong>Web / CSS:</strong> usa el archivo <code>.woff2</code> con <code>@font-face</code> y activa <code>font-feature-settings: "calt" 1;</code>.</li>
              </ol>
            </details>
          </section>
        </div>

        <section className="backup-bar">
          <div>
            <h3>Respaldo local de tu proyecto</h3>
            <p className="hint-text">
              Guarda tu alfabeto y trazos en un archivo <code>.json</code> para editarlo luego o moverlo a otro dispositivo.
            </p>
          </div>
          <div className="backup-actions">
            <button type="button" className="btn btn-secondary" onClick={onExportJson}>
              <FileJson size={16} aria-hidden="true" />
              <span>Exportar .JSON</span>
            </button>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => importInputRef.current?.click()}
            >
              <Upload size={16} aria-hidden="true" />
              <span>Importar .JSON</span>
            </button>
            <input
              ref={importInputRef}
              type="file"
              accept="application/json,.json"
              className="visually-hidden"
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) onImportJsonFile(file)
                e.target.value = ''
              }}
            />
          </div>
        </section>
      </div>

      <div className="dialog-footer">
        <button type="button" className="btn btn-secondary" onClick={onClose}>
          Cerrar
        </button>
      </div>
    </dialog>
  )
}
