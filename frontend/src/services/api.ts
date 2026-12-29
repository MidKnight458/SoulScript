import type {
  AuthUser,
  CharsetPreset,
  CompileFontResponse,
  FontSettings,
  GlyphRecord,
  SheetScanResponse,
  StudioPreferences,
} from '../types/studio'

function getApiBase(): string {
  const configured = import.meta.env.VITE_API_URL
  if (typeof configured === 'string' && configured.trim()) {
    return configured.trim().replace(/\/$/, '')
  }
  return ''
}

function readCookie(name: string): string | null {
  if (typeof document === 'undefined') return null
  const prefix = `${encodeURIComponent(name)}=`
  for (const part of document.cookie.split(';')) {
    const trimmed = part.trim()
    if (trimmed.startsWith(prefix)) {
      return decodeURIComponent(trimmed.slice(prefix.length))
    }
  }
  return null
}

function getCsrfToken(preferredCookieName?: string | null): string {
  const candidates = [
    preferredCookieName,
    '__Host-soulscript_csrf',
    'soulscript_csrf',
  ].filter(Boolean) as string[]
  for (const name of candidates) {
    const val = readCookie(name)
    if (val) return val
  }
  return ''
}

async function parseErrorDetail(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { detail?: string; error?: string }
    if (typeof body.detail === 'string' && body.detail) return body.detail
    if (typeof body.error === 'string' && body.error) return body.error
  } catch {
    // Fallback to HTTP status
  }
  return `Error del servidor (${response.status})`
}

export async function compileFontApi(
  glyphs: GlyphRecord[],
  settings: FontSettings,
): Promise<CompileFontResponse> {
  const payload = {
    letras: glyphs.map((g) => ({
      caracter: g.char,
      variante: g.variant,
      strokes: g.source === 'canvas' && g.strokes?.length ? g.strokes : undefined,
      canvas_width: g.canvasWidth,
      canvas_height: g.canvasHeight,
      svg_path: g.source === 'paper' || !g.strokes?.length ? g.rasterDataUrl : undefined,
    })),
    metadata: {
      family_name: settings.familyName,
      designer: settings.designer,
      letter_spacing: settings.letterSpacing,
      space_width: settings.spaceWidth,
      smoothing: settings.smoothing,
      size_scale: settings.sizeScale,
      enable_calt: settings.enableCalt,
      formats: settings.formats,
    },
  }

  const response = await fetch(`${getApiBase()}/api/fonts/compile`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify(payload),
  })

  if (!response.ok) {
    throw new Error(await parseErrorDetail(response))
  }
  return (await response.json()) as CompileFontResponse
}

export function getTemplatePdfUrl(
  preset: CharsetPreset,
  variants: number,
  paper: 'a4' | 'letter',
): string {
  const params = new URLSearchParams({
    preset,
    variants: String(variants),
    paper,
  })
  return `${getApiBase()}/api/sheet/template.pdf?${params.toString()}`
}

export async function scanSheetApi(
  file: File,
  preset: CharsetPreset,
  variants: number,
  page: number,
): Promise<SheetScanResponse> {
  const form = new FormData()
  form.append('file', file)
  form.append('preset', preset)
  form.append('variants', String(variants))
  form.append('page', String(page))

  const response = await fetch(`${getApiBase()}/api/sheet/scan`, {
    method: 'POST',
    credentials: 'same-origin',
    body: form,
  })

  if (!response.ok) {
    throw new Error(await parseErrorDetail(response))
  }
  return (await response.json()) as SheetScanResponse
}

export interface AuthMeResponse {
  oauth_enabled: boolean
  authenticated: boolean
  user: AuthUser | null
  preferences: Record<string, unknown> | null
  csrf_cookie_name?: string | null
}

export async function fetchAuthConfigApi(): Promise<{
  oauth_enabled: boolean
  providers: string[]
}> {
  const response = await fetch(`${getApiBase()}/api/auth/config`, {
    credentials: 'same-origin',
  })
  if (!response.ok) {
    return { oauth_enabled: false, providers: [] }
  }
  return (await response.json()) as { oauth_enabled: boolean; providers: string[] }
}

export async function fetchAuthMeApi(): Promise<AuthMeResponse> {
  const response = await fetch(`${getApiBase()}/api/auth/me`, {
    credentials: 'same-origin',
  })
  if (!response.ok) {
    return { oauth_enabled: false, authenticated: false, user: null, preferences: null }
  }
  return (await response.json()) as AuthMeResponse
}

export function getOAuthLoginUrl(provider: string): string {
  return `${getApiBase()}/api/auth/login/${encodeURIComponent(provider)}`
}

export async function saveCloudPreferencesApi(
  prefs: StudioPreferences,
  csrfCookieName?: string | null,
): Promise<void> {
  const response = await fetch(`${getApiBase()}/api/preferences`, {
    method: 'PUT',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRF-Token': getCsrfToken(csrfCookieName),
    },
    body: JSON.stringify({
      theme: prefs.theme,
      stroke_width: prefs.strokeWidth,
      nib_style: prefs.nibStyle,
      nib_angle: prefs.nibAngle,
      show_guidelines: prefs.showGuidelines,
      show_ghost_letter: prefs.showGhostLetter,
      show_onion_skin: prefs.showOnionSkin,
      charset_preset: prefs.charsetPreset,
      default_family_name: prefs.defaultFamilyName,
      letter_spacing: prefs.letterSpacing,
      space_width: prefs.spaceWidth,
      smoothing: prefs.smoothing,
      size_scale: prefs.sizeScale,
    }),
  })
  if (!response.ok) {
    throw new Error(await parseErrorDetail(response))
  }
}

export async function logoutApi(csrfCookieName?: string | null): Promise<void> {
  await fetch(`${getApiBase()}/api/auth/logout`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'X-CSRF-Token': getCsrfToken(csrfCookieName),
    },
  })
}
