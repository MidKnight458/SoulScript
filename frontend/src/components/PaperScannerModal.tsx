import { useEffect, useRef, useState } from 'react'
import {
  CheckCircle2,
  Download,
  FileScan,
  ImageUp,
  TriangleAlert,
  X,
} from 'lucide-react'
import { CHARSET_PRESETS } from '../constants/charsets'
import { getTemplatePdfUrl, scanSheetApi } from '../services/api'
import type { CharsetPreset, ScannedGlyph, SheetScanResponse } from '../types/studio'

interface PaperScannerModalProps {
  open: boolean
  defaultPreset: CharsetPreset
  onClose: () => void
  onImportGlyphs: (glyphs: ScannedGlyph[]) => void
  onNotify: (tone: 'info' | 'success' | 'warning' | 'error', text: string) => void
}

const CELLS_PER_PAGE = 56

export function PaperScannerModal({
  open,
  defaultPreset,
  onClose,
  onImportGlyphs,
  onNotify,
}: PaperScannerModalProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const [preset, setPreset] = useState<CharsetPreset>(defaultPreset)
  const [variants, setVariants] = useState<number>(1)
  const [paper, setPaper] = useState<'a4' | 'letter'>('a4')
  const [page, setPage] = useState<number>(1)
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [scanning, setScanning] = useState(false)
  const [scanResult, setScanResult] = useState<SheetScanResponse | null>(null)
  const [selectedIndices, setSelectedIndices] = useState<Set<number>>(new Set())

  const totalPages = Math.max(
    1,
    Math.ceil((CHARSET_PRESETS[preset].chars.length * variants) / CELLS_PER_PAGE),
  )
  const clampedPage = Math.min(page, totalPages)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open && !dialog.open) {
      dialog.showModal()
    } else if (!open && dialog.open) {
      dialog.close()
    }
  }, [open])

  const handleScan = async () => {
    if (!selectedFile) {
      onNotify('warning', 'Selecciona primero una foto o escaneo de tu plantilla rellena.')
      return
    }
    setScanning(true)
    try {
      const result = await scanSheetApi(selectedFile, preset, variants, clampedPage)
      setScanResult(result)
      setSelectedIndices(new Set(result.glyphs.map((_, i) => i)))
      if (result.glyphs.length > 0) {
        onNotify('success', `Se detectaron ${result.glyphs.length} letras en la hoja ${result.page}.`)
      } else {
        onNotify('warning', 'No se detectaron trazos en la hoja seleccionada.')
      }
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Error al escanear la plantilla.')
    } finally {
      setScanning(false)
    }
  }

  const toggleIndex = (idx: number) => {
    setSelectedIndices((prev) => {
      const next = new Set(prev)
      if (next.has(idx)) next.delete(idx)
      else next.add(idx)
      return next
    })
  }

  const handleConfirmImport = () => {
    if (!scanResult) return
    const chosen = scanResult.glyphs.filter((_, idx) => selectedIndices.has(idx))
    if (chosen.length === 0) {
      onNotify('warning', 'Marca al menos un glifo para importar.')
      return
    }
    onImportGlyphs(chosen)
    onNotify('success', `Se importaron ${chosen.length} glifos al estudio.`)
    onClose()
  }

  return (
    <dialog
      ref={dialogRef}
      className="studio-dialog studio-dialog-wide"
      aria-labelledby="paper-dialog-title"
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
          <FileScan size={20} aria-hidden="true" />
          <h2 id="paper-dialog-title">Modo Papel — Sin tableta ni stylus</h2>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Cerrar ventana">
          <X size={18} aria-hidden="true" />
        </button>
      </div>

      <div className="dialog-body">
        <p className="dialog-lead">
          Escribe con bolígrafo o rotulador real sobre papel, toma una foto o escanea la hoja y SoulScript recortará y alineará cada letra automáticamente.
        </p>

        <div className="paper-steps-grid">
          <section className="step-card">
            <h3>1. Descarga e imprime la plantilla</h3>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="paper-preset">Juego de caracteres</label>
                <select
                  id="paper-preset"
                  value={preset}
                  onChange={(e) => setPreset(e.target.value as CharsetPreset)}
                >
                  <option value="esencial">Esencial (69 caracteres)</option>
                  <option value="espanol">Español completo (92 caracteres)</option>
                  <option value="completo">Estudio completo (108 caracteres)</option>
                </select>
              </div>

              <div className="field">
                <label htmlFor="paper-variants">Variantes por letra</label>
                <select
                  id="paper-variants"
                  value={variants}
                  onChange={(e) => setVariants(Number(e.target.value))}
                >
                  <option value={1}>1 variante (rápido)</option>
                  <option value={2}>2 variantes</option>
                  <option value={3}>3 variantes (máxima naturalidad)</option>
                </select>
              </div>

              <div className="field">
                <label htmlFor="paper-size">Tamaño de papel</label>
                <select
                  id="paper-size"
                  value={paper}
                  onChange={(e) => setPaper(e.target.value as 'a4' | 'letter')}
                >
                  <option value="a4">A4 (210 × 297 mm)</option>
                  <option value="letter">Carta / Letter</option>
                </select>
              </div>
            </div>

            <p className="hint-text">
              Esta plantilla genera <strong>{totalPages} {totalPages === 1 ? 'hoja' : 'hojas'}</strong>. Usa bolígrafo negro o azul oscuro; las guías rosadas se eliminan automáticamente.
            </p>

            <a
              className="btn btn-primary"
              href={getTemplatePdfUrl(preset, variants, paper)}
              download
            >
              <Download size={16} aria-hidden="true" />
              <span>Descargar plantilla PDF</span>
            </a>
          </section>

          <section className="step-card">
            <h3>2. Sube foto o escaneo de tu hoja</h3>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="scan-page-number">Número de hoja subida</label>
                <select
                  id="scan-page-number"
                  value={clampedPage}
                  onChange={(e) => setPage(Number(e.target.value))}
                >
                  {Array.from({ length: totalPages }, (_, idx) => idx + 1).map((p) => (
                    <option key={p} value={p}>
                      Hoja {p} de {totalPages}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field field-span">
                <label htmlFor="scan-file-input">Imagen de la plantilla (PNG, JPG o WebP, máx. 10 MB)</label>
                <input
                  id="scan-file-input"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => {
                    const file = e.target.files?.[0] ?? null
                    setSelectedFile(file)
                    setScanResult(null)
                  }}
                />
              </div>
            </div>

            <button
              type="button"
              className="btn btn-accent"
              onClick={handleScan}
              disabled={!selectedFile || scanning}
            >
              <ImageUp size={16} aria-hidden="true" />
              <span>{scanning ? 'Analizando perspectiva y recortando…' : 'Escanear y segmentar letras'}</span>
            </button>
          </section>
        </div>

        {scanResult && (
          <section className="scan-results">
            <div className="scan-results-header">
              <div className="alignment-status">
                {scanResult.alignment_mode === 'fiducial' ? (
                  <span className="status-tag status-ok">
                    <CheckCircle2 size={15} aria-hidden="true" />
                    Alineación exacta ({scanResult.markers_found}/4 esquinas)
                  </span>
                ) : (
                  <span className="status-tag status-warn">
                    <TriangleAlert size={15} aria-hidden="true" />
                    Alineación aproximada ({scanResult.markers_found}/4 esquinas)
                  </span>
                )}
                <span className="muted-meta">
                  {selectedIndices.size} de {scanResult.glyphs.length} seleccionadas
                </span>
              </div>

              {scanResult.glyphs.length > 0 && (
                <div className="scan-bulk-actions">
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setSelectedIndices(new Set(scanResult.glyphs.map((_, i) => i)))}
                  >
                    Marcar todas
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setSelectedIndices(new Set())}
                  >
                    Desmarcar
                  </button>
                </div>
              )}
            </div>

            {scanResult.warnings.length > 0 && (
              <ul className="warning-list">
                {scanResult.warnings.map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            )}

            {scanResult.glyphs.length > 0 && (
              <div className="scanned-grid">
                {scanResult.glyphs.map((item, idx) => {
                  const checked = selectedIndices.has(idx)
                  return (
                    <label
                      key={`${item.caracter}-${item.variante}-${idx}`}
                      className={`scanned-card ${checked ? 'is-checked' : ''}`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleIndex(idx)}
                      />
                      <span className="scanned-card-label">
                        {item.caracter}
                        {variants > 1 ? ` · V${item.variante + 1}` : ''}
                      </span>
                      <img
                        src={item.png_data_url}
                        alt={`Carácter ${item.caracter} detectado`}
                      />
                    </label>
                  )
                })}
              </div>
            )}
          </section>
        )}
      </div>

      <div className="dialog-footer">
        <button type="button" className="btn btn-secondary" onClick={onClose}>
          Cerrar
        </button>
        {scanResult && scanResult.glyphs.length > 0 && (
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleConfirmImport}
            disabled={selectedIndices.size === 0}
          >
            Importar {selectedIndices.size} glifos al proyecto
          </button>
        )}
      </div>
    </dialog>
  )
}
