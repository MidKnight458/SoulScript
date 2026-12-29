import { useEffect, useRef, useState } from 'react'
import { Cloud, LogOut, Monitor, Moon, Settings, Sun, Trash2, X } from 'lucide-react'
import { getOAuthLoginUrl } from '../services/api'
import type {
  AuthState,
  CharsetPreset,
  StudioPreferences,
  ThemePreference,
} from '../types/studio'

interface SettingsModalProps {
  open: boolean
  theme: ThemePreference
  systemScheme: 'light' | 'dark'
  preferences: StudioPreferences
  auth: AuthState
  onChangeTheme: (theme: ThemePreference) => void
  onUpdatePreferences: (patch: Partial<StudioPreferences>) => void
  onSyncCloud: () => Promise<void>
  onLogout: () => Promise<void>
  onResetProject: () => Promise<void>
  onClose: () => void
}

export function SettingsModal({
  open,
  theme,
  systemScheme,
  preferences,
  auth,
  onChangeTheme,
  onUpdatePreferences,
  onSyncCloud,
  onLogout,
  onResetProject,
  onClose,
}: SettingsModalProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const [confirmingReset, setConfirmingReset] = useState(false)
  const [syncing, setSyncing] = useState(false)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open && !dialog.open) {
      setConfirmingReset(false)
      dialog.showModal()
    } else if (!open && dialog.open) {
      dialog.close()
    }
  }, [open])

  const handleSync = async () => {
    setSyncing(true)
    try {
      await onSyncCloud()
    } finally {
      setSyncing(false)
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="studio-dialog"
      aria-labelledby="settings-dialog-title"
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
          <Settings size={20} aria-hidden="true" />
          <h2 id="settings-dialog-title">Ajustes del Estudio</h2>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Cerrar ajustes">
          <X size={18} aria-hidden="true" />
        </button>
      </div>

      <div className="dialog-body settings-stack">
        <section className="settings-section">
          <h3>Apariencia</h3>
          <div className="theme-selector" role="group" aria-label="Tema de color">
            <button
              type="button"
              className={`theme-option ${theme === 'system' ? 'is-active' : ''}`}
              aria-pressed={theme === 'system'}
              onClick={() => {
                onChangeTheme('system')
                onUpdatePreferences({ theme: 'system' })
              }}
            >
              <Monitor size={16} aria-hidden="true" />
              <span>Sistema ({systemScheme === 'dark' ? 'Oscuro' : 'Claro'})</span>
            </button>
            <button
              type="button"
              className={`theme-option ${theme === 'light' ? 'is-active' : ''}`}
              aria-pressed={theme === 'light'}
              onClick={() => {
                onChangeTheme('light')
                onUpdatePreferences({ theme: 'light' })
              }}
            >
              <Sun size={16} aria-hidden="true" />
              <span>Claro</span>
            </button>
            <button
              type="button"
              className={`theme-option ${theme === 'dark' ? 'is-active' : ''}`}
              aria-pressed={theme === 'dark'}
              onClick={() => {
                onChangeTheme('dark')
                onUpdatePreferences({ theme: 'dark' })
              }}
            >
              <Moon size={16} aria-hidden="true" />
              <span>Oscuro</span>
            </button>
          </div>
        </section>

        <section className="settings-section">
          <h3>Lienzo y conjunto de caracteres</h3>
          <div className="field">
            <label htmlFor="settings-charset-select">Juego de caracteres activo</label>
            <select
              id="settings-charset-select"
              value={preferences.charsetPreset}
              onChange={(e) =>
                onUpdatePreferences({ charsetPreset: e.target.value as CharsetPreset })
              }
            >
              <option value="esencial">Esencial (A-Z, a-z, Ñ/ñ, 0-9, básicos)</option>
              <option value="espanol">Español completo (con áéíóúü, Ñ/ñ, ¡¿)</option>
              <option value="completo">Estudio completo (108 caracteres y símbolos)</option>
            </select>
          </div>

          <label className="toggle-row" htmlFor="pref-guidelines">
            <input
              id="pref-guidelines"
              type="checkbox"
              checked={preferences.showGuidelines}
              onChange={(e) => onUpdatePreferences({ showGuidelines: e.target.checked })}
            />
            <span>Mostrar guías tipográficas (ascendente, altura x, línea base)</span>
          </label>

          <label className="toggle-row" htmlFor="pref-ghost">
            <input
              id="pref-ghost"
              type="checkbox"
              checked={preferences.showGhostLetter}
              onChange={(e) => onUpdatePreferences({ showGhostLetter: e.target.checked })}
            />
            <span>Mostrar letra guía fantasma de referencia</span>
          </label>

          <label className="toggle-row" htmlFor="pref-onion">
            <input
              id="pref-onion"
              type="checkbox"
              checked={preferences.showOnionSkin}
              onChange={(e) => onUpdatePreferences({ showOnionSkin: e.target.checked })}
            />
            <span>Activar papel cebolla de Variante 1 en Variantes 2 y 3</span>
          </label>
        </section>

        <section className="settings-section">
          <h3>Cuenta y preferencias</h3>
          {!auth.oauthEnabled ? (
            <p className="hint-text">
              <Cloud size={15} className="inline-icon" aria-hidden="true" /> Modo 100% local y privado activo: tus trazos se autoguardan en IndexedDB sin necesidad de crear cuenta. Puedes respaldar en <code>.JSON</code> desde <strong>Exportar</strong>.
            </p>
          ) : auth.authenticated && auth.user ? (
            <div className="account-card">
              <div className="account-info">
                {auth.user.avatar_url && (
                  <img
                    src={auth.user.avatar_url}
                    alt=""
                    className="account-avatar"
                    referrerPolicy="no-referrer"
                  />
                )}
                <div>
                  <strong>{auth.user.display_name}</strong>
                  {auth.user.email_masked && (
                    <span className="muted-meta">{auth.user.email_masked}</span>
                  )}
                </div>
              </div>
              <div className="account-actions">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={handleSync}
                  disabled={syncing}
                >
                  <Cloud size={15} aria-hidden="true" />
                  <span>{syncing ? 'Guardando…' : 'Sincronizar preferencias'}</span>
                </button>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => void onLogout()}
                >
                  <LogOut size={15} aria-hidden="true" />
                  <span>Cerrar sesión</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="oauth-login-group">
              <p className="hint-text">
                Opcional: inicia sesión para sincronizar tus preferencias de estudio (tema, grosor, pluma y métricas).
              </p>
              <div className="oauth-buttons">
                {auth.providers.includes('google') && (
                  <a className="btn btn-secondary" href={getOAuthLoginUrl('google')}>
                    Continuar con Google
                  </a>
                )}
                {auth.providers.includes('github') && (
                  <a className="btn btn-secondary" href={getOAuthLoginUrl('github')}>
                    Continuar con GitHub
                  </a>
                )}
              </div>
            </div>
          )}
        </section>

        <details className="shortcuts-details">
          <summary>Atajos de teclado</summary>
          <table className="shortcuts-table">
            <caption className="visually-hidden">Atajos de teclado del estudio</caption>
            <thead>
              <tr>
                <th scope="col">Atajo</th>
                <th scope="col">Acción</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><kbd>Ctrl</kbd> / <kbd>⌘</kbd> + <kbd>Z</kbd></td>
                <td>Deshacer último trazo</td>
              </tr>
              <tr>
                <td><kbd>Ctrl</kbd> / <kbd>⌘</kbd> + <kbd>Y</kbd></td>
                <td>Rehacer trazo</td>
              </tr>
              <tr>
                <td><kbd>1</kbd>, <kbd>2</kbd>, <kbd>3</kbd></td>
                <td>Cambiar entre Variante 1, 2 y 3</td>
              </tr>
              <tr>
                <td><kbd>←</kbd> / <kbd>→</kbd></td>
                <td>Carácter anterior / siguiente</td>
              </tr>
            </tbody>
          </table>
        </details>

        <section className="settings-section danger-zone">
          <h3>Reiniciar proyecto</h3>
          {!confirmingReset ? (
            <button
              type="button"
              className="btn btn-danger-outline"
              onClick={() => setConfirmingReset(true)}
            >
              <Trash2 size={16} aria-hidden="true" />
              <span>Borrar todos los glifos locales</span>
            </button>
          ) : (
            <div className="confirm-box">
              <p>¿Seguro que deseas eliminar todos los glifos guardados en este navegador? Exporta un respaldo <code>.JSON</code> antes si los necesitas.</p>
              <div className="confirm-actions">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setConfirmingReset(false)}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={async () => {
                    await onResetProject()
                    setConfirmingReset(false)
                    onClose()
                  }}
                >
                  Sí, borrar todo
                </button>
              </div>
            </div>
          )}
        </section>
      </div>

      <div className="dialog-footer">
        <button type="button" className="btn btn-primary" onClick={onClose}>
          Listo
        </button>
      </div>
    </dialog>
  )
}
