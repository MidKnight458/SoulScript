import { AlertCircle, CheckCircle2, Info, TriangleAlert, X } from 'lucide-react'
import type { ToastMessage } from '../types/studio'

interface ToastRegionProps {
  toasts: ToastMessage[]
  onDismiss: (id: string) => void
}

export function ToastRegion({ toasts, onDismiss }: ToastRegionProps) {
  if (toasts.length === 0) return null

  return (
    <div className="toast-stack" role="region" aria-label="Notificaciones" aria-live="polite">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={`toast toast-${toast.tone}`}
          role={toast.tone === 'error' ? 'alert' : 'status'}
        >
          <span className="toast-icon" aria-hidden="true">
            {toast.tone === 'success' && <CheckCircle2 size={18} />}
            {toast.tone === 'error' && <AlertCircle size={18} />}
            {toast.tone === 'warning' && <TriangleAlert size={18} />}
            {toast.tone === 'info' && <Info size={18} />}
          </span>
          <p className="toast-text">{toast.text}</p>
          <button
            type="button"
            className="icon-btn toast-close"
            onClick={() => onDismiss(toast.id)}
            aria-label="Cerrar notificación"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  )
}
