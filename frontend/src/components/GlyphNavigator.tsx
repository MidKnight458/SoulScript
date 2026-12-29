import { useMemo, useState } from 'react'
import { Check, Search } from 'lucide-react'
import { CHARSET_PRESETS } from '../constants/charsets'
import type { CharsetPreset, GlyphRecord } from '../types/studio'
import { glyphKey } from '../types/studio'

interface GlyphNavigatorProps {
  preset: CharsetPreset
  glyphs: Record<string, GlyphRecord>
  selectedChar: string
  selectedVariant: number
  completionPct: number
  coveredChars: number
  totalChars: number
  searchInputId?: string
  onSelectChar: (char: string, variant?: number) => void
}

type StatusFilter = 'all' | 'pending' | 'done'

export function GlyphNavigator({
  preset,
  glyphs,
  selectedChar,
  completionPct,
  coveredChars,
  totalChars,
  searchInputId = 'glyph-search-input',
  onSelectChar,
}: GlyphNavigatorProps) {
  const presetInfo = CHARSET_PRESETS[preset]
  const [groupId, setGroupId] = useState<'all' | 'upper' | 'lower' | 'digits' | 'symbols'>('all')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [query, setQuery] = useState('')

  const visibleChars = useMemo(() => {
    const baseList =
      groupId === 'all'
        ? presetInfo.chars
        : (presetInfo.groups.find((g) => g.id === groupId)?.chars ?? presetInfo.chars)

    const trimmed = query.trim()
    return baseList.filter((ch) => {
      if (trimmed && !ch.toLowerCase().includes(trimmed.toLowerCase())) {
        return false
      }
      const hasAny =
        Boolean(glyphs[glyphKey(ch, 0)]) ||
        Boolean(glyphs[glyphKey(ch, 1)]) ||
        Boolean(glyphs[glyphKey(ch, 2)])
      if (statusFilter === 'done') return hasAny
      if (statusFilter === 'pending') return !hasAny
      return true
    })
  }, [groupId, glyphs, presetInfo, query, statusFilter])

  return (
    <div className="glyph-navigator">
      <div className="navigator-top">
        <div className="navigator-heading-row">
          <h2>Caracteres</h2>
          <span className="pill-badge">
            {coveredChars}/{totalChars} ({completionPct}%)
          </span>
        </div>

        <div
          className="progress-track"
          role="progressbar"
          aria-label="Completado del juego de caracteres"
          aria-valuenow={completionPct}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div
            className="progress-fill"
            style={{ width: `${completionPct}%` }}
          />
        </div>

        <div className="search-field">
          <label htmlFor={searchInputId} className="visually-hidden">
            Buscar carácter
          </label>
          <Search size={15} className="search-icon" aria-hidden="true" />
          <input
            id={searchInputId}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filtrar carácter (ej. ñ, Á, ?)…"
            autoComplete="off"
          />
        </div>

        <div className="chip-scroller" role="group" aria-label="Filtrar por categoría">
          <button
            type="button"
            className={`chip ${groupId === 'all' ? 'is-active' : ''}`}
            aria-pressed={groupId === 'all'}
            onClick={() => setGroupId('all')}
          >
            Todos
          </button>
          {presetInfo.groups.map((grp) => (
            <button
              key={grp.id}
              type="button"
              className={`chip ${groupId === grp.id ? 'is-active' : ''}`}
              aria-pressed={groupId === grp.id}
              onClick={() => setGroupId(grp.id)}
            >
              {grp.shortLabel}
            </button>
          ))}
        </div>

        <div className="status-segmented" role="group" aria-label="Filtrar por estado">
          {(
            [
              ['all', 'Todos'],
              ['pending', 'Pendientes'],
              ['done', 'Listos'],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              className={`seg-btn ${statusFilter === val ? 'is-active' : ''}`}
              aria-pressed={statusFilter === val}
              onClick={() => setStatusFilter(val)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="glyph-grid" role="list" aria-label="Cuadrícula de caracteres">
        {visibleChars.length === 0 ? (
          <p className="empty-filter-msg">No hay caracteres que coincidan con el filtro.</p>
        ) : (
          visibleChars.map((ch) => {
            const v0 = glyphs[glyphKey(ch, 0)]
            const v1 = glyphs[glyphKey(ch, 1)]
            const v2 = glyphs[glyphKey(ch, 2)]
            const variantsDone = [Boolean(v0), Boolean(v1), Boolean(v2)]
            const count = variantsDone.filter(Boolean).length
            const previewThumb = v0?.thumbnailUrl ?? v1?.thumbnailUrl ?? v2?.thumbnailUrl
            const isSelected = ch === selectedChar

            return (
              <div key={ch} role="listitem">
                <button
                  type="button"
                  className={`glyph-tile ${isSelected ? 'is-selected' : ''} ${count > 0 ? 'has-ink' : ''}`}
                  aria-current={isSelected ? 'true' : undefined}
                  aria-label={`Carácter ${ch}, ${count} de 3 variantes listas`}
                  onClick={() => onSelectChar(ch, 0)}
                >
                  <span className="glyph-tile-label" aria-hidden="true">
                    {ch}
                  </span>
                  <span className="glyph-tile-visual" aria-hidden="true">
                    {previewThumb ? (
                      <img src={previewThumb} alt="" className="glyph-thumb" />
                    ) : (
                      <span className="glyph-placeholder">{ch}</span>
                    )}
                  </span>
                  <span className="glyph-tile-dots" aria-hidden="true">
                    {variantsDone.map((filled, idx) => (
                      <span key={idx} className={`var-dot ${filled ? 'is-filled' : ''}`} />
                    ))}
                  </span>
                  {count === 3 && (
                    <span className="glyph-complete-mark" aria-hidden="true">
                      <Check size={10} />
                    </span>
                  )}
                </button>
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}
