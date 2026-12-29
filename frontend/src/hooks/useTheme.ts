import { useCallback, useEffect, useState } from 'react'
import type { ThemePreference } from '../types/studio'

const STORAGE_KEY = 'soulscript-color-scheme'

function readStoredTheme(): ThemePreference {
  try {
    const val = localStorage.getItem(STORAGE_KEY)
    if (val === 'light' || val === 'dark') return val
  } catch {
    // Ignore storage access errors
  }
  return 'system'
}

function applyMetaColorScheme(theme: ThemePreference): void {
  if (typeof document === 'undefined') return
  const meta = document.querySelector('meta[name="color-scheme"]')
  const value = theme === 'system' ? 'light dark' : theme
  if (meta) {
    meta.setAttribute('content', value)
  }
}

function readSystemDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-color-scheme: dark)').matches
}

/**
 * Follows modern-web-guidance `dark-mode-toggle`:
 * - Defaults to system (`light dark` in <meta name="color-scheme">)
 * - Stores literal `light` or `dark` override in localStorage; deletes key on `system`
 * - Syncs across browser tabs via `storage` event
 * - Never auto-deletes a stored override when the OS changes
 */
export function useTheme() {
  const [theme, setThemeState] = useState<ThemePreference>(() => readStoredTheme())
  const [systemDark, setSystemDark] = useState<boolean>(() => readSystemDark())

  useEffect(() => {
    applyMetaColorScheme(theme)
  }, [theme])

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = (event: MediaQueryListEvent) => setSystemDark(event.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY) {
        const next = event.newValue === 'light' || event.newValue === 'dark' ? event.newValue : 'system'
        setThemeState(next)
        applyMetaColorScheme(next)
      }
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  const setTheme = useCallback((next: ThemePreference) => {
    setThemeState(next)
    applyMetaColorScheme(next)
    try {
      if (next === 'system') {
        localStorage.removeItem(STORAGE_KEY)
      } else {
        localStorage.setItem(STORAGE_KEY, next)
      }
    } catch {
      // Theme still applies in-memory even if persistence is blocked
    }
  }, [])

  return {
    theme,
    setTheme,
    resolvedScheme: theme === 'system' ? (systemDark ? 'dark' : 'light') : theme,
    systemScheme: systemDark ? ('dark' as const) : ('light' as const),
  }
}
