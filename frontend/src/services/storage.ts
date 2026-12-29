import type {
  CharsetPreset,
  FontSettings,
  GlyphRecord,
  SerializedProjectV2,
  StudioPreferences,
} from '../types/studio'

const DB_NAME = 'soulscript_studio_v2'
const DB_VERSION = 1
const STORE_PROJECT = 'project_state'
const PROJECT_KEY = 'active_project'
const PREFS_STORAGE_KEY = 'soulscript-preferences-v2'

export function normalizeLegacyFamilyName(name?: string): string {
  const trimmed = (name ?? '').trim()
  if (!trimmed || trimmed.toLowerCase() === 'miletra') {
    return 'SoulScript'
  }
  return trimmed
}

export const DEFAULT_FONT_SETTINGS: FontSettings = {
  familyName: 'SoulScript',
  designer: '',
  letterSpacing: 55,
  spaceWidth: 320,
  smoothing: 0.5,
  sizeScale: 1.0,
  enableCalt: true,
  formats: ['otf', 'ttf', 'woff2'],
}

export const DEFAULT_PREFERENCES: StudioPreferences = {
  theme: 'system',
  strokeWidth: 18,
  nibStyle: 'mono',
  nibAngle: 35,
  showGuidelines: true,
  showGhostLetter: true,
  showOnionSkin: true,
  charsetPreset: 'espanol',
  defaultFamilyName: 'SoulScript',
  letterSpacing: 55,
  spaceWidth: 320,
  smoothing: 0.5,
  sizeScale: 1.0,
}

export interface PersistedProjectState {
  settings: FontSettings
  charsetPreset: CharsetPreset
  glyphs: Record<string, GlyphRecord>
  updatedAt: number
}

function openDatabase(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null)
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(STORE_PROJECT)) {
          db.createObjectStore(STORE_PROJECT)
        }
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

export async function loadProjectFromIndexedDB(): Promise<PersistedProjectState | null> {
  const db = await openDatabase()
  if (!db) return null

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_PROJECT, 'readonly')
      const store = tx.objectStore(STORE_PROJECT)
      const req = store.get(PROJECT_KEY)
      req.onsuccess = () => {
        db.close()
        const result = req.result as PersistedProjectState | undefined
        if (result && typeof result === 'object' && result.glyphs) {
          resolve({
            ...result,
            settings: {
              ...DEFAULT_FONT_SETTINGS,
              ...result.settings,
              familyName: normalizeLegacyFamilyName(result.settings?.familyName),
            },
          })
        } else {
          resolve(null)
        }
      }
      req.onerror = () => {
        db.close()
        resolve(null)
      }
    } catch {
      db.close()
      resolve(null)
    }
  })
}

export async function saveProjectToIndexedDB(state: PersistedProjectState): Promise<void> {
  const db = await openDatabase()
  if (!db) return

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_PROJECT, 'readwrite')
      const store = tx.objectStore(STORE_PROJECT)
      store.put(state, PROJECT_KEY)
      tx.oncomplete = () => {
        db.close()
        resolve()
      }
      tx.onerror = () => {
        db.close()
        resolve()
      }
    } catch {
      db.close()
      resolve()
    }
  })
}

export async function clearProjectInIndexedDB(): Promise<void> {
  const db = await openDatabase()
  if (!db) return

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_PROJECT, 'readwrite')
      tx.objectStore(STORE_PROJECT).delete(PROJECT_KEY)
      tx.oncomplete = () => {
        db.close()
        resolve()
      }
      tx.onerror = () => {
        db.close()
        resolve()
      }
    } catch {
      db.close()
      resolve()
    }
  })
}

export function loadLocalPreferences(): StudioPreferences {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY)
    if (!raw) return { ...DEFAULT_PREFERENCES }
    const parsed = JSON.parse(raw) as Partial<StudioPreferences>
    return {
      ...DEFAULT_PREFERENCES,
      ...parsed,
      defaultFamilyName: normalizeLegacyFamilyName(parsed.defaultFamilyName),
    }
  } catch {
    return { ...DEFAULT_PREFERENCES }
  }
}

export function saveLocalPreferences(prefs: StudioPreferences): void {
  try {
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs))
  } catch {
    // Ignore quota or privacy-mode storage errors
  }
}

export function serializeProjectJson(
  settings: FontSettings,
  charsetPreset: CharsetPreset,
  glyphs: Record<string, GlyphRecord>,
): string {
  const payload: SerializedProjectV2 = {
    version: 2,
    exportedAt: new Date().toISOString(),
    settings,
    charsetPreset,
    glyphs,
  }
  return JSON.stringify(payload, null, 2)
}

export function parseImportedProjectJson(rawText: string): SerializedProjectV2 {
  const parsed = JSON.parse(rawText) as Partial<SerializedProjectV2>
  if (!parsed || parsed.version !== 2 || typeof parsed.glyphs !== 'object' || !parsed.glyphs) {
    throw new Error('El archivo no corresponde a un proyecto válido de SoulScript v2.')
  }

  const sanitizedGlyphs: Record<string, GlyphRecord> = {}
  const entries = Object.entries(parsed.glyphs)
  if (entries.length > 600) {
    throw new Error('El archivo de proyecto excede el límite permitido de glifos.')
  }

  for (const [key, item] of entries) {
    if (!item || typeof item.char !== 'string' || item.char.length !== 1) continue
    const variant = Number(item.variant)
    if (!Number.isInteger(variant) || variant < 0 || variant > 5) continue
    const source = item.source === 'paper' ? 'paper' : 'canvas'
    sanitizedGlyphs[key] = {
      char: item.char,
      variant,
      source,
      strokes: Array.isArray(item.strokes) ? item.strokes : undefined,
      canvasWidth: Number(item.canvasWidth) || 500,
      canvasHeight: Number(item.canvasHeight) || 500,
      rasterDataUrl:
        typeof item.rasterDataUrl === 'string' && item.rasterDataUrl.startsWith('data:image/')
          ? item.rasterDataUrl
          : undefined,
      thumbnailUrl:
        typeof item.thumbnailUrl === 'string' && item.thumbnailUrl.startsWith('data:image/')
          ? item.thumbnailUrl
          : undefined,
      updatedAt: Number(item.updatedAt) || Date.now(),
    }
  }

  const preset: CharsetPreset =
    parsed.charsetPreset === 'esencial' ||
    parsed.charsetPreset === 'espanol' ||
    parsed.charsetPreset === 'completo'
      ? parsed.charsetPreset
      : 'espanol'

  return {
    version: 2,
    exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : new Date().toISOString(),
    charsetPreset: preset,
    settings: {
      ...DEFAULT_FONT_SETTINGS,
      ...(parsed.settings ?? {}),
      familyName: normalizeLegacyFamilyName(parsed.settings?.familyName),
    },
    glyphs: sanitizedGlyphs,
  }
}
