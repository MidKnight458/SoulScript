import { useCallback, useEffect, useRef, useState } from 'react'
import { Eye, Grid2x2, PenTool, X } from 'lucide-react'
import { DrawingCanvas } from './components/DrawingCanvas'
import { ExportModal } from './components/ExportModal'
import { GlyphNavigator } from './components/GlyphNavigator'
import { HeaderBar } from './components/HeaderBar'
import { LivePreview } from './components/LivePreview'
import { PaperScannerModal } from './components/PaperScannerModal'
import { SettingsModal } from './components/SettingsModal'
import { ToastRegion } from './components/ToastRegion'
import { useAuth } from './hooks/useAuth'
import { useFontCompiler } from './hooks/useFontCompiler'
import { useStudioProject } from './hooks/useStudioProject'
import { useTheme } from './hooks/useTheme'
import type { FontFormat, StudioPreferences, ToastMessage, WorkspaceTab } from './types/studio'
import { glyphKey } from './types/studio'

export default function App() {
  const { theme, setTheme, systemScheme } = useTheme()
  const project = useStudioProject()
  const compiler = useFontCompiler()

  const [mobileTab, setMobileTab] = useState<WorkspaceTab>('draw')
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [paperModalOpen, setPaperModalOpen] = useState(false)
  const [exportModalOpen, setExportModalOpen] = useState(false)
  const [settingsModalOpen, setSettingsModalOpen] = useState(false)
  const [toasts, setToasts] = useState<ToastMessage[]>([])

  const drawerDialogRef = useRef<HTMLDialogElement | null>(null)

  const notify = useCallback((tone: ToastMessage['tone'], text: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    setToasts((prev) => [...prev.slice(-3), { id, tone, text }])
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id))
    }, 5000)
  }, [])

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id))
  }, [])

  const { updatePreferences } = project

  const handleCloudPrefsLoaded = useCallback(
    (cloudPrefs: Partial<StudioPreferences>) => {
      updatePreferences(cloudPrefs)
      if (cloudPrefs.theme) {
        setTheme(cloudPrefs.theme)
      }
    },
    [updatePreferences, setTheme],
  )

  const { auth, syncPreferences, logout } = useAuth(handleCloudPrefsLoaded)

  // Keep document title reflecting active font family
  useEffect(() => {
    document.title = `${project.settings.familyName || 'SoulScript'} — SoulScript Studio`
  }, [project.settings.familyName])

  const openGlyphDrawer = () => {
    setDrawerOpen(true)
    const dlg = drawerDialogRef.current
    if (dlg && !dlg.open) dlg.showModal()
  }

  const closeGlyphDrawer = () => {
    setDrawerOpen(false)
    const dlg = drawerDialogRef.current
    if (dlg && dlg.open) dlg.close()
  }

  const handleSelectChar = (char: string, variant = 0) => {
    project.setSelectedChar(char)
    project.setSelectedVariant(variant)
    closeGlyphDrawer()
    setMobileTab('draw')
  }

  const handleCompile = async () => {
    try {
      const result = await compiler.compile(project.glyphList, project.settings)
      const formatsCount = Object.keys(result.artifacts).length
      notify(
        'success',
        `Fuente «${result.family_name}» compilada (${result.glyph_count} glifos, ${formatsCount} ${formatsCount === 1 ? 'formato' : 'formatos'}).`,
      )
      if (result.warnings.length > 0) {
        notify('warning', result.warnings[0])
      }
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'No se pudo compilar la tipografía.')
    }
  }

  const handleDownloadFormat = (format: FontFormat) => {
    const ok = compiler.downloadFormat(format)
    if (ok) {
      notify('success', `Descargando ${project.settings.familyName}.${format}`)
    } else {
      notify('warning', `Primero compila incluyendo el formato .${format.toUpperCase()}.`)
    }
  }

  const handleExportJson = () => {
    const json = project.exportProjectJson()
    const blob = new Blob([json], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `${project.settings.familyName.replace(/\s+/g, '') || 'SoulScript'}-proyecto.json`
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    window.setTimeout(() => URL.revokeObjectURL(url), 4000)
    notify('success', 'Respaldo de proyecto exportado (.JSON).')
  }

  const handleImportJsonFile = async (file: File) => {
    try {
      const text = await file.text()
      const importedCount = project.importProjectJson(text)
      notify('success', `Proyecto cargado con ${importedCount} glifos.`)
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'No se pudo importar el archivo JSON.')
    }
  }

  const handleSyncCloud = async () => {
    try {
      await syncPreferences({ ...project.preferences, theme })
      notify('success', 'Preferencias sincronizadas en tu cuenta.')
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'No se pudieron sincronizar las preferencias.')
    }
  }

  const currentGlyph = project.glyphs[glyphKey(project.selectedChar, project.selectedVariant)]
  const baseVariantGlyph = project.glyphs[glyphKey(project.selectedChar, 0)]
  const charVariants: [typeof currentGlyph, typeof currentGlyph, typeof currentGlyph] = [
    project.glyphs[glyphKey(project.selectedChar, 0)],
    project.glyphs[glyphKey(project.selectedChar, 1)],
    project.glyphs[glyphKey(project.selectedChar, 2)],
  ]
  const variantStatus: [boolean, boolean, boolean] = [
    Boolean(charVariants[0]),
    Boolean(charVariants[1]),
    Boolean(charVariants[2]),
  ]
  const charIndex = Math.max(0, project.activeChars.indexOf(project.selectedChar))

  return (
    <div className="studio-shell">
      <a href="#studio-main" className="skip-link visually-hidden">
        Saltar al área de trabajo
      </a>

      <HeaderBar
        familyName={project.settings.familyName}
        coveredChars={project.stats.coveredChars}
        totalChars={project.stats.totalChars}
        drawnGlyphs={project.stats.drawnGlyphs}
        compiling={compiler.compiling}
        hasCompiledFont={Boolean(compiler.compiled)}
        auth={auth}
        onOpenGlyphDrawer={openGlyphDrawer}
        onOpenPaperScanner={() => setPaperModalOpen(true)}
        onCompile={() => void handleCompile()}
        onOpenExport={() => setExportModalOpen(true)}
        onOpenSettings={() => setSettingsModalOpen(true)}
      />

      {/* Mobile / narrow-screen workspace tab switcher */}
      <nav className="mobile-tabbar" aria-label="Vistas del estudio">
        <button
          type="button"
          className={`mobile-tab ${mobileTab === 'draw' ? 'is-active' : ''}`}
          aria-pressed={mobileTab === 'draw'}
          onClick={() => setMobileTab('draw')}
        >
          <PenTool size={17} aria-hidden="true" />
          <span>Lienzo</span>
        </button>
        <button
          type="button"
          className={`mobile-tab ${mobileTab === 'glyphs' ? 'is-active' : ''}`}
          aria-pressed={mobileTab === 'glyphs'}
          onClick={() => setMobileTab('glyphs')}
        >
          <Grid2x2 size={17} aria-hidden="true" />
          <span>Caracteres ({project.stats.coveredChars})</span>
        </button>
        <button
          type="button"
          className={`mobile-tab ${mobileTab === 'preview' ? 'is-active' : ''}`}
          aria-pressed={mobileTab === 'preview'}
          onClick={() => setMobileTab('preview')}
        >
          <Eye size={17} aria-hidden="true" />
          <span>Espécimen</span>
        </button>
      </nav>

      <main id="studio-main" className="studio-workspace" data-mobile-tab={mobileTab} tabIndex={-1}>
        <aside className="studio-sidebar" aria-label="Mapa de caracteres">
          <GlyphNavigator
            preset={project.charsetPreset}
            glyphs={project.glyphs}
            selectedChar={project.selectedChar}
            selectedVariant={project.selectedVariant}
            completionPct={project.stats.completionPct}
            coveredChars={project.stats.coveredChars}
            totalChars={project.stats.totalChars}
            onSelectChar={handleSelectChar}
          />
        </aside>

        <div className="studio-canvas-col">
          <DrawingCanvas
            char={project.selectedChar}
            variant={project.selectedVariant}
            currentGlyph={currentGlyph}
            baseVariantGlyph={baseVariantGlyph}
            variantStatus={variantStatus}
            charIndex={charIndex}
            totalChars={project.activeChars.length}
            strokeWidth={project.preferences.strokeWidth}
            nibStyle={project.preferences.nibStyle}
            nibAngle={project.preferences.nibAngle}
            showGuidelines={project.preferences.showGuidelines}
            showGhostLetter={project.preferences.showGhostLetter}
            showOnionSkin={project.preferences.showOnionSkin}
            onChangeStrokeWidth={(strokeWidth) => project.updatePreferences({ strokeWidth })}
            onChangeNibStyle={(nibStyle) => project.updatePreferences({ nibStyle })}
            onChangeNibAngle={(nibAngle) => project.updatePreferences({ nibAngle })}
            onToggleGhost={() =>
              project.updatePreferences({ showGhostLetter: !project.preferences.showGhostLetter })
            }
            onToggleOnion={() =>
              project.updatePreferences({ showOnionSkin: !project.preferences.showOnionSkin })
            }
            onSelectVariant={project.setSelectedVariant}
            onSaveStrokes={project.saveCanvasGlyph}
            onClearGlyph={project.clearGlyph}
            onPrevChar={() => project.stepGlyph(-1, false)}
            onNextChar={() => project.stepGlyph(1, false)}
            onNextStep={() => project.stepGlyph(1, true)}
          />
        </div>

        <div className="studio-preview-col">
          <LivePreview
            previewReady={compiler.previewReady}
            previewFontFamily={compiler.previewFontFamily}
            previewFontVersion={compiler.previewFontVersion}
            compiled={compiler.compiled}
            compiling={compiler.compiling}
            drawnGlyphs={project.stats.drawnGlyphs}
            selectedChar={project.selectedChar}
            selectedVariant={project.selectedVariant}
            charVariants={charVariants}
            onSelectVariant={(v) => {
              project.setSelectedVariant(v)
              setMobileTab('draw')
            }}
            onCompile={() => void handleCompile()}
          />
        </div>
      </main>

      {/* Tablet / small-laptop slide-over native <dialog> drawer for glyph navigation */}
      <dialog
        ref={drawerDialogRef}
        id="glyph-drawer"
        className="glyph-drawer"
        aria-label="Mapa de caracteres"
        onClose={() => setDrawerOpen(false)}
        onClick={(e) => {
          if (e.target === drawerDialogRef.current) closeGlyphDrawer()
        }}
      >
        {drawerOpen && (
          <div className="drawer-sheet">
            <div className="drawer-header">
              <h2>Mapa de caracteres</h2>
              <button
                type="button"
                className="icon-btn"
                onClick={closeGlyphDrawer}
                aria-label="Cerrar mapa de caracteres"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
            <div className="drawer-body">
              <GlyphNavigator
                preset={project.charsetPreset}
                glyphs={project.glyphs}
                selectedChar={project.selectedChar}
                selectedVariant={project.selectedVariant}
                completionPct={project.stats.completionPct}
                coveredChars={project.stats.coveredChars}
                totalChars={project.stats.totalChars}
                searchInputId="drawer-glyph-search"
                onSelectChar={handleSelectChar}
              />
            </div>
          </div>
        )}
      </dialog>

      <PaperScannerModal
        open={paperModalOpen}
        defaultPreset={project.charsetPreset}
        onClose={() => setPaperModalOpen(false)}
        onImportGlyphs={(items) => project.importScannedGlyphs(items)}
        onNotify={notify}
      />

      <ExportModal
        open={exportModalOpen}
        settings={project.settings}
        compiled={compiler.compiled}
        compiling={compiler.compiling}
        drawnGlyphs={project.stats.drawnGlyphs}
        onUpdateSettings={project.setSettings}
        onCompile={handleCompile}
        onDownloadFormat={handleDownloadFormat}
        onExportJson={handleExportJson}
        onImportJsonFile={(file) => void handleImportJsonFile(file)}
        onClose={() => setExportModalOpen(false)}
      />

      <SettingsModal
        open={settingsModalOpen}
        theme={theme}
        systemScheme={systemScheme}
        preferences={project.preferences}
        auth={auth}
        onChangeTheme={setTheme}
        onUpdatePreferences={project.updatePreferences}
        onSyncCloud={handleSyncCloud}
        onLogout={logout}
        onResetProject={async () => {
          await project.resetProject()
          notify('info', 'Proyecto reiniciado. Todos los glifos locales fueron borrados.')
        }}
        onClose={() => setSettingsModalOpen(false)}
      />

      <ToastRegion toasts={toasts} onDismiss={dismissToast} />
    </div>
  )
}
