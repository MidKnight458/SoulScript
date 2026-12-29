import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CHARSET_PRESETS, LOGICAL_CANVAS_SIZE } from '../constants/charsets'
import {
  clearProjectInIndexedDB,
  DEFAULT_FONT_SETTINGS,
  loadLocalPreferences,
  loadProjectFromIndexedDB,
  parseImportedProjectJson,
  saveLocalPreferences,
  saveProjectToIndexedDB,
  serializeProjectJson,
} from '../services/storage'
import type {
  CharsetPreset,
  FontSettings,
  GlyphRecord,
  ScannedGlyph,
  StrokeData,
  StudioPreferences,
} from '../types/studio'
import { glyphKey } from '../types/studio'
import { generateStrokeThumbnail, hasVisibleInk } from '../utils/strokeRenderer'

export function useStudioProject() {
  const [hydrated, setHydrated] = useState(false)
  const [preferences, setPreferencesState] = useState<StudioPreferences>(() => loadLocalPreferences())
  const [charsetPreset, setCharsetPreset] = useState<CharsetPreset>(preferences.charsetPreset)
  const [settings, setSettings] = useState<FontSettings>(() => ({
    ...DEFAULT_FONT_SETTINGS,
    familyName: preferences.defaultFamilyName,
    letterSpacing: preferences.letterSpacing,
    spaceWidth: preferences.spaceWidth,
    smoothing: preferences.smoothing,
    sizeScale: preferences.sizeScale,
  }))
  const [glyphs, setGlyphs] = useState<Record<string, GlyphRecord>>({})

  const [selectedCharRaw, setSelectedChar] = useState<string>('A')
  const [selectedVariant, setSelectedVariant] = useState<number>(0)
  const [projectEpoch, setProjectEpoch] = useState<number>(0)

  const saveTimerRef = useRef<number | null>(null)

  // Hydrate persisted glyphs from IndexedDB on initial mount
  useEffect(() => {
    let active = true
    ;(async () => {
      const saved = await loadProjectFromIndexedDB()
      if (!active) return
      if (saved) {
        setSettings({ ...DEFAULT_FONT_SETTINGS, ...saved.settings })
        setCharsetPreset(saved.charsetPreset || 'espanol')
        setGlyphs(saved.glyphs || {})
        setProjectEpoch((e) => e + 1)
      }
      setHydrated(true)
    })()
    return () => {
      active = false
    }
  }, [])

  // Debounced IndexedDB persistence whenever project changes after hydration
  useEffect(() => {
    if (!hydrated) return
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current)
    saveTimerRef.current = window.setTimeout(() => {
      void saveProjectToIndexedDB({
        settings,
        charsetPreset,
        glyphs,
        updatedAt: Date.now(),
      })
    }, 350)
    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current)
    }
  }, [hydrated, settings, charsetPreset, glyphs])

  const activeChars = useMemo(() => CHARSET_PRESETS[charsetPreset].chars, [charsetPreset])
  const selectedChar = activeChars.includes(selectedCharRaw) ? selectedCharRaw : (activeChars[0] ?? 'A')

  const updatePreferences = useCallback((patch: Partial<StudioPreferences>) => {
    setPreferencesState((prev) => {
      const next = { ...prev, ...patch }
      saveLocalPreferences(next)
      return next
    })
    if (patch.charsetPreset) setCharsetPreset(patch.charsetPreset)
    if (
      patch.defaultFamilyName !== undefined ||
      patch.letterSpacing !== undefined ||
      patch.spaceWidth !== undefined ||
      patch.smoothing !== undefined ||
      patch.sizeScale !== undefined
    ) {
      setSettings((prev) => ({
        ...prev,
        familyName: patch.defaultFamilyName ?? prev.familyName,
        letterSpacing: patch.letterSpacing ?? prev.letterSpacing,
        spaceWidth: patch.spaceWidth ?? prev.spaceWidth,
        smoothing: patch.smoothing ?? prev.smoothing,
        sizeScale: patch.sizeScale ?? prev.sizeScale,
      }))
    }
  }, [])

  const saveCanvasGlyph = useCallback((char: string, variant: number, strokes: StrokeData[]) => {
    const key = glyphKey(char, variant)
    setGlyphs((prev) => {
      if (!hasVisibleInk(strokes)) {
        if (!(key in prev)) return prev
        const next = { ...prev }
        delete next[key]
        return next
      }
      const thumb = generateStrokeThumbnail(strokes, LOGICAL_CANVAS_SIZE, 96)
      return {
        ...prev,
        [key]: {
          char,
          variant,
          source: 'canvas',
          strokes,
          canvasWidth: LOGICAL_CANVAS_SIZE,
          canvasHeight: LOGICAL_CANVAS_SIZE,
          thumbnailUrl: thumb,
          updatedAt: Date.now(),
        },
      }
    })
  }, [])

  const clearGlyph = useCallback((char: string, variant: number) => {
    const key = glyphKey(char, variant)
    setGlyphs((prev) => {
      if (!(key in prev)) return prev
      const next = { ...prev }
      delete next[key]
      return next
    })
  }, [])

  const importScannedGlyphs = useCallback((scanned: ScannedGlyph[]) => {
    setGlyphs((prev) => {
      const next = { ...prev }
      const now = Date.now()
      for (const item of scanned) {
        const key = glyphKey(item.caracter, item.variante)
        next[key] = {
          char: item.caracter,
          variant: item.variante,
          source: 'paper',
          canvasWidth: 256,
          canvasHeight: 256,
          rasterDataUrl: item.png_data_url,
          thumbnailUrl: item.png_data_url,
          updatedAt: now,
        }
      }
      return next
    })
  }, [])

  const stepGlyph = useCallback(
    (direction: 1 | -1, advanceVariantFirst = false) => {
      if (advanceVariantFirst && direction === 1 && selectedVariant < 2) {
        setSelectedVariant(selectedVariant + 1)
        return
      }
      const idx = activeChars.indexOf(selectedChar)
      if (idx === -1) return
      const nextIdx = (idx + direction + activeChars.length) % activeChars.length
      setSelectedChar(activeChars[nextIdx])
      setSelectedVariant(0)
    },
    [activeChars, selectedChar, selectedVariant],
  )

  const resetProject = useCallback(async () => {
    setGlyphs({})
    setSelectedChar(activeChars[0] ?? 'A')
    setSelectedVariant(0)
    setProjectEpoch((e) => e + 1)
    await clearProjectInIndexedDB()
  }, [activeChars])

  const exportProjectJson = useCallback(() => {
    return serializeProjectJson(settings, charsetPreset, glyphs)
  }, [settings, charsetPreset, glyphs])

  const importProjectJson = useCallback((rawText: string) => {
    const parsed = parseImportedProjectJson(rawText)
    setSettings(parsed.settings)
    setCharsetPreset(parsed.charsetPreset)
    setGlyphs(parsed.glyphs)
    setProjectEpoch((e) => e + 1)
    return Object.keys(parsed.glyphs).length
  }, [])

  const glyphList = useMemo(() => Object.values(glyphs), [glyphs])

  const stats = useMemo(() => {
    const uniqueChars = new Set<string>()
    let variantTotal = 0
    for (const g of glyphList) {
      if (activeChars.includes(g.char)) {
        uniqueChars.add(g.char)
      }
      if (g.variant > 0) variantTotal += 1
    }
    return {
      drawnGlyphs: glyphList.length,
      coveredChars: uniqueChars.size,
      totalChars: activeChars.length,
      variantCount: variantTotal,
      completionPct: activeChars.length
        ? Math.round((uniqueChars.size / activeChars.length) * 100)
        : 0,
    }
  }, [glyphList, activeChars])

  return {
    hydrated,
    projectEpoch,
    preferences,
    updatePreferences,
    charsetPreset,
    setCharsetPreset,
    settings,
    setSettings,
    glyphs,
    glyphList,
    activeChars,
    selectedChar,
    setSelectedChar,
    selectedVariant,
    setSelectedVariant,
    saveCanvasGlyph,
    clearGlyph,
    importScannedGlyphs,
    stepGlyph,
    resetProject,
    exportProjectJson,
    importProjectJson,
    stats,
  }
}
