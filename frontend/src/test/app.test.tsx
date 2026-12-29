import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../App'

describe('SoulScript Studio UI', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((url: string) => {
        if (url.includes('/api/auth/config')) {
          return Promise.resolve({
            ok: true,
            json: () => Promise.resolve({ oauth_enabled: false, providers: [] }),
          })
        }
        return Promise.resolve({ ok: true, json: () => Promise.resolve({}) })
      }),
    )
  })

  it('renders Spanish alphabet including Ñ and accented characters with zero blocking login prompts', async () => {
    render(<App />)

    expect(await screen.findByRole('heading', { level: 1, name: 'SoulScript' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Carácter Ñ, 0 de 3 variantes listas' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Carácter á, 0 de 3 variantes listas' })).toBeInTheDocument()

    // Ensure no login blocker interferes with anonymous users
    expect(screen.queryByText(/Iniciar sesión obligatorio/i)).not.toBeInTheDocument()
  })

  it('switches characters, variants, and opens Paper Scanner and Settings dialogs natively', async () => {
    const user = userEvent.setup()
    render(<App />)

    // Select Spanish Ñ directly from the glyph map
    const enyeBtn = await screen.findByRole('button', { name: 'Carácter Ñ, 0 de 3 variantes listas' })
    await user.click(enyeBtn)
    expect(screen.getByRole('heading', { name: 'Carácter «Ñ»' })).toBeInTheDocument()

    // Switch to Variant 2
    const v2Buttons = screen.getAllByRole('button', { name: 'V2' })
    await user.click(v2Buttons[0])
    expect(v2Buttons[0]).toHaveAttribute('aria-pressed', 'true')

    // Open Paper Scanner modal for users without stylus/tablet
    await user.click(screen.getByRole('button', { name: /Modo Papel/i }))
    expect(screen.getByRole('heading', { name: /Modo Papel — Sin tableta ni stylus/i })).toBeVisible()
    const pdfLink = screen.getByRole('link', { name: /Descargar plantilla PDF/i })
    expect(pdfLink).toHaveAttribute('href', expect.stringContaining('/api/sheet/template.pdf'))

    await user.click(screen.getByRole('button', { name: 'Cerrar ventana' }))

    // Open Settings modal and toggle dark theme via <meta name="color-scheme">
    await user.click(screen.getByRole('button', { name: /Ajustes/i }))
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Ajustes del Estudio/i })).toBeVisible()
    })

    await user.click(screen.getByRole('button', { name: 'Oscuro' }))
    expect(localStorage.getItem('soulscript-color-scheme')).toBe('dark')
  })
})
