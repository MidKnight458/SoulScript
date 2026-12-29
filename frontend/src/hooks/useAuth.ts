import { useCallback, useEffect, useState } from 'react'
import {
  fetchAuthConfigApi,
  fetchAuthMeApi,
  logoutApi,
  saveCloudPreferencesApi,
} from '../services/api'
import type { AuthState, StudioPreferences } from '../types/studio'

function mapBackendPreferences(raw: Record<string, unknown> | null): Partial<StudioPreferences> | null {
  if (!raw) return null
  const out: Partial<StudioPreferences> = {}
  if (raw.theme === 'system' || raw.theme === 'light' || raw.theme === 'dark') out.theme = raw.theme
  if (typeof raw.stroke_width === 'number') out.strokeWidth = raw.stroke_width
  if (raw.nib_style === 'mono' || raw.nib_style === 'calligraphy' || raw.nib_style === 'marker') {
    out.nibStyle = raw.nib_style
  }
  if (typeof raw.nib_angle === 'number') out.nibAngle = raw.nib_angle
  if (typeof raw.show_guidelines === 'boolean') out.showGuidelines = raw.show_guidelines
  if (typeof raw.show_ghost_letter === 'boolean') out.showGhostLetter = raw.show_ghost_letter
  if (typeof raw.show_onion_skin === 'boolean') out.showOnionSkin = raw.show_onion_skin
  if (
    raw.charset_preset === 'esencial' ||
    raw.charset_preset === 'espanol' ||
    raw.charset_preset === 'completo'
  ) {
    out.charsetPreset = raw.charset_preset
  }
  if (typeof raw.default_family_name === 'string') out.defaultFamilyName = raw.default_family_name
  if (typeof raw.letter_spacing === 'number') out.letterSpacing = raw.letter_spacing
  if (typeof raw.space_width === 'number') out.spaceWidth = raw.space_width
  if (typeof raw.smoothing === 'number') out.smoothing = raw.smoothing
  if (typeof raw.size_scale === 'number') out.sizeScale = raw.size_scale
  return out
}

export function useAuth(onCloudPreferencesLoaded?: (prefs: Partial<StudioPreferences>) => void) {
  const [auth, setAuth] = useState<AuthState>({
    loaded: false,
    oauthEnabled: false,
    providers: [],
    authenticated: false,
    user: null,
    csrfCookieName: null,
  })

  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const config = await fetchAuthConfigApi()
        if (!active) return
        if (!config.oauth_enabled) {
          setAuth({
            loaded: true,
            oauthEnabled: false,
            providers: [],
            authenticated: false,
            user: null,
            csrfCookieName: null,
          })
          return
        }
        const me = await fetchAuthMeApi()
        if (!active) return
        setAuth({
          loaded: true,
          oauthEnabled: true,
          providers: config.providers,
          authenticated: me.authenticated,
          user: me.user,
          csrfCookieName: me.csrf_cookie_name ?? null,
        })
        if (me.authenticated && me.preferences && onCloudPreferencesLoaded) {
          const mapped = mapBackendPreferences(me.preferences)
          if (mapped) onCloudPreferencesLoaded(mapped)
        }
      } catch {
        if (active) {
          setAuth((prev) => ({ ...prev, loaded: true }))
        }
      }
    })()
    return () => {
      active = false
    }
  }, [onCloudPreferencesLoaded])

  const syncPreferences = useCallback(
    async (prefs: StudioPreferences) => {
      if (!auth.oauthEnabled || !auth.authenticated) return
      await saveCloudPreferencesApi(prefs, auth.csrfCookieName)
    },
    [auth.authenticated, auth.csrfCookieName, auth.oauthEnabled],
  )

  const logout = useCallback(async () => {
    await logoutApi(auth.csrfCookieName)
    setAuth((prev) => ({
      ...prev,
      authenticated: false,
      user: null,
      csrfCookieName: null,
    }))
    // Full reload clears client-side caches per Secure Session Lifecycle guidelines
    window.location.href = '/'
  }, [auth.csrfCookieName])

  return { auth, syncPreferences, logout }
}
