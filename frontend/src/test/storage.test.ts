import { beforeEach, describe, expect, it } from 'vitest'
import {
  clearProjectInIndexedDB,
  DEFAULT_FONT_SETTINGS,
  loadProjectFromIndexedDB,
  parseImportedProjectJson,
  saveProjectToIndexedDB,
  serializeProjectJson,
} from '../services/storage'
import type { GlyphRecord } from '../types/studio'

const sampleGlyph: GlyphRecord = {
  char: 'Ñ',
  variant: 0,
  source: 'canvas',
  canvasWidth: 500,
  canvasHeight: 500,
  strokes: [
    {
      width: 18,
      tool: 'pen',
      nib: 'calligraphy',
      angle: 35,
      points: [
        { x: 120, y: 380, pressure: 0.5 },
        { x: 120, y: 120, pressure: 0.7 },
      ],
    },
  ],
  updatedAt: 1700000000000,
}

describe('Local-first storage & JSON portability', () => {
  beforeEach(async () => {
    await clearProjectInIndexedDB()
  })

  it('persists and hydrates glyphs in IndexedDB', async () => {
    await saveProjectToIndexedDB({
      settings: { ...DEFAULT_FONT_SETTINGS, familyName: 'SoulScriptLocal' },
      charsetPreset: 'espanol',
      glyphs: { 'Ñ::0': sampleGlyph },
      updatedAt: Date.now(),
    })

    const loaded = await loadProjectFromIndexedDB()
    expect(loaded).not.toBeNull()
    expect(loaded?.settings.familyName).toBe('SoulScriptLocal')
    expect(loaded?.glyphs['Ñ::0']?.char).toBe('Ñ')
  })

  it('migrates legacy MiLetra family name to SoulScript on load and import', async () => {
    await saveProjectToIndexedDB({
      settings: { ...DEFAULT_FONT_SETTINGS, familyName: 'MiLetra' },
      charsetPreset: 'espanol',
      glyphs: { 'Ñ::0': sampleGlyph },
      updatedAt: Date.now(),
    })

    const loaded = await loadProjectFromIndexedDB()
    expect(loaded?.settings.familyName).toBe('SoulScript')

    const json = serializeProjectJson(
      { ...DEFAULT_FONT_SETTINGS, familyName: 'MiLetra' },
      'espanol',
      { 'Ñ::0': sampleGlyph },
    )
    const parsed = parseImportedProjectJson(json)
    expect(parsed.settings.familyName).toBe('SoulScript')
  })

  it('roundtrips valid SoulScript v2 JSON and rejects invalid payloads', () => {
    const json = serializeProjectJson(DEFAULT_FONT_SETTINGS, 'espanol', { 'Ñ::0': sampleGlyph })
    const parsed = parseImportedProjectJson(json)
    expect(parsed.version).toBe(2)
    expect(parsed.glyphs['Ñ::0']?.char).toBe('Ñ')

    expect(() => parseImportedProjectJson('{"version": 1}')).toThrow()
    expect(() => parseImportedProjectJson('not json')).toThrow()
  })
})
