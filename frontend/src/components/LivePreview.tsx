import { useState } from 'react'
import { CheckCircle2, Clock, Sparkles } from 'lucide-react'
import { SPECIMEN_PRESETS } from '../constants/charsets'
import type { CompileFontResponse, GlyphRecord } from '../types/studio'

interface LivePreviewProps {
  previewReady: boolean
  previewFontFamily: string
  previewFontVersion: number
  compiled: CompileFontResponse | null
  compiling: boolean
  drawnGlyphs: number
  selectedChar: string
  selectedVariant: number
  charVariants: [GlyphRecord | undefined, GlyphRecord | undefined, GlyphRecord | undefined]
  onSelectVariant: (variant: number) => void
  onCompile: () => void
}

export function LivePreview({
  previewReady,
  previewFontFamily,
  previewFontVersion,
  compiled,
  compiling,
  drawnGlyphs,
  selectedChar,
  selectedVariant,
  charVariants,
  onSelectVariant,
  onCompile,
}: LivePreviewProps) {
  const [text, setText] = useState(SPECIMEN_PRESETS[0].text)
  const [fontSizeRem, setFontSizeRem] = useState(2.6)
  const [lineHeight, setLineHeight] = useState(1.35)
  const [trackingEm, setTrackingEm] = useState(0)
  const [caltPreviewOn, setCaltPreviewOn] = useState(true)

  return (
    <section className="studio-panel preview-studio" aria-labelledby="preview-panel-heading">
      <div className="preview-header">
        <div>
          <h2 id="preview-panel-heading" className="panel-title">
            Espécimen en vivo
          </h2>
          <p className="panel-subtitle">
            {compiled
              ? `${compiled.family_name} · ${compiled.glyph_count} glifos (${compiled.variant_glyph_count} variantes)`
              : 'Compila para probar tu letra real en el navegador'}
          </p>
        </div>

        <span className={`live-pill ${previewReady ? 'is-live' : ''}`}>
          {previewReady ? (
            <CheckCircle2 size={14} aria-hidden="true" />
          ) : (
            <Clock size={14} aria-hidden="true" />
          )}
          <span>{previewReady ? 'En vivo' : 'Pendiente'}</span>
        </span>
      </div>

      <div className="chip-scroller" role="group" aria-label="Textos de prueba rápidos">
        {SPECIMEN_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            className="chip"
            onClick={() => setText(preset.text)}
          >
            {preset.label}
          </button>
        ))}
      </div>

      <div className="specimen-box">
        <label htmlFor="specimen-textarea" className="visually-hidden">
          Texto de prueba con tu tipografía
        </label>
        <textarea
          id="specimen-textarea"
          key={previewFontVersion}
          value={text}
          onChange={(e) => setText(e.target.value)}
          spellCheck={false}
          className={`specimen-textarea ${previewReady ? 'uses-live-font' : ''}`}
          style={{
            fontFamily: previewReady ? `'${previewFontFamily}', serif` : undefined,
            fontSize: `${fontSizeRem}rem`,
            lineHeight,
            letterSpacing: `${trackingEm}em`,
            fontFeatureSettings: caltPreviewOn ? '"calt" 1' : '"calt" 0',
          }}
        />
        {!previewReady && (
          <div className="specimen-overlay-cta">
            <span className="hint-text">Dibuja 1+ letras y compila para ver tu fuente aquí</span>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={onCompile}
              disabled={drawnGlyphs === 0 || compiling}
            >
              <Sparkles size={15} aria-hidden="true" />
              <span>{compiling ? 'Compilando…' : 'Generar vista previa'}</span>
            </button>
          </div>
        )}
      </div>

      <div className="preview-controls">
        <div className="slider-control">
          <label htmlFor="preview-size-slider">
            Tamaño <strong>{fontSizeRem.toFixed(1)}rem</strong>
          </label>
          <input
            id="preview-size-slider"
            type="range"
            min={1.4}
            max={5.5}
            step={0.1}
            value={fontSizeRem}
            onChange={(e) => setFontSizeRem(Number(e.target.value))}
          />
        </div>

        <div className="slider-control">
          <label htmlFor="preview-leading-slider">
            Interlineado <strong>{lineHeight.toFixed(2)}</strong>
          </label>
          <input
            id="preview-leading-slider"
            type="range"
            min={1.0}
            max={2.1}
            step={0.05}
            value={lineHeight}
            onChange={(e) => setLineHeight(Number(e.target.value))}
          />
        </div>

        <div className="slider-control">
          <label htmlFor="preview-tracking-slider">
            Espaciado <strong>{trackingEm.toFixed(2)}em</strong>
          </label>
          <input
            id="preview-tracking-slider"
            type="range"
            min={-0.06}
            max={0.2}
            step={0.01}
            value={trackingEm}
            onChange={(e) => setTrackingEm(Number(e.target.value))}
          />
        </div>

        <label className="toggle-row" htmlFor="calt-preview-toggle">
          <input
            id="calt-preview-toggle"
            type="checkbox"
            checked={caltPreviewOn}
            onChange={(e) => setCaltPreviewOn(e.target.checked)}
          />
          <span>Variación orgánica OpenType (<code>calt</code>)</span>
        </label>
      </div>

      <div className="variant-compare">
        <h3 className="sub-heading">Variantes de «{selectedChar}»</h3>
        <div className="variant-strip">
          {charVariants.map((glyph, idx) => (
            <button
              key={idx}
              type="button"
              className={`variant-card ${selectedVariant === idx ? 'is-active' : ''}`}
              aria-pressed={selectedVariant === idx}
              onClick={() => onSelectVariant(idx)}
            >
              <span className="variant-card-label">V{idx + 1}</span>
              <span className="variant-card-preview" aria-hidden="true">
                {glyph?.thumbnailUrl ? (
                  <img src={glyph.thumbnailUrl} alt="" />
                ) : (
                  <span className="variant-empty">Vacía</span>
                )}
              </span>
            </button>
          ))}
        </div>
      </div>
    </section>
  )
}
