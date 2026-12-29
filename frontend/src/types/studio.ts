export type NibStyle = 'mono' | 'calligraphy' | 'marker'
export type DrawingTool = 'pen' | 'eraser'
export type ThemePreference = 'system' | 'light' | 'dark'
export type CharsetPreset = 'esencial' | 'espanol' | 'completo'
export type FontFormat = 'otf' | 'ttf' | 'woff2'
export type WorkspaceTab = 'draw' | 'glyphs' | 'preview'

export interface StrokePoint {
  x: number
  y: number
  pressure: number
}

export interface StrokeData {
  points: StrokePoint[]
  width: number
  tool: DrawingTool
  nib: NibStyle
  angle: number
}

export interface GlyphRecord {
  char: string
  variant: number // 0, 1, 2
  source: 'canvas' | 'paper'
  strokes?: StrokeData[]
  canvasWidth: number
  canvasHeight: number
  rasterDataUrl?: string // Used for scanned paper glyphs or imported rasters
  thumbnailUrl?: string // Compact preview thumbnail for glyph grid
  updatedAt: number
}

export interface FontSettings {
  familyName: string
  designer: string
  letterSpacing: number
  spaceWidth: number
  smoothing: number
  sizeScale: number
  enableCalt: boolean
  formats: FontFormat[]
}

export interface StudioPreferences {
  theme: ThemePreference
  strokeWidth: number
  nibStyle: NibStyle
  nibAngle: number
  showGuidelines: boolean
  showGhostLetter: boolean
  showOnionSkin: boolean
  charsetPreset: CharsetPreset
  defaultFamilyName: string
  letterSpacing: number
  spaceWidth: number
  smoothing: number
  sizeScale: number
}

export interface CompiledFontArtifact {
  format: FontFormat
  filename: string
  mime_type: string
  data_base64: string
  size_bytes: number
}

export interface CompileFontResponse {
  font_file: string
  filename: string
  family_name: string
  glyph_count: number
  variant_glyph_count: number
  calt_enabled: boolean
  artifacts: Record<string, CompiledFontArtifact>
  warnings: string[]
}

export interface ScannedGlyph {
  caracter: string
  variante: number
  png_data_url: string
  ink_ratio: number
  page: number
  cell_index: number
}

export interface SheetScanResponse {
  preset: string
  page: number
  total_pages: number
  alignment_mode: 'fiducial' | 'fallback'
  markers_found: number
  glyphs: ScannedGlyph[]
  warnings: string[]
}

export interface AuthUser {
  id: string
  provider: 'google' | 'github' | string
  display_name: string
  email_masked: string | null
  avatar_url: string | null
}

export interface AuthState {
  loaded: boolean
  oauthEnabled: boolean
  providers: string[]
  authenticated: boolean
  user: AuthUser | null
  csrfCookieName: string | null
}

export interface ToastMessage {
  id: string
  tone: 'info' | 'success' | 'warning' | 'error'
  text: string
}

export interface SerializedProjectV2 {
  version: 2
  exportedAt: string
  settings: FontSettings
  charsetPreset: CharsetPreset
  glyphs: Record<string, GlyphRecord>
}

export function glyphKey(char: string, variant: number): string {
  return `${char}::${variant}`
}
