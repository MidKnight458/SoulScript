import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  Eraser,
  Eye,
  FileScan,
  Layers,
  Pen,
  Redo2,
  RotateCcw,
  SkipForward,
  Trash2,
  Undo2,
} from 'lucide-react'
import { LOGICAL_CANVAS_SIZE } from '../constants/charsets'
import type {
  DrawingTool,
  GlyphRecord,
  NibStyle,
  StrokeData,
  StrokePoint,
} from '../types/studio'
import { renderStrokesToCanvas } from '../utils/strokeRenderer'

interface DrawingCanvasProps {
  char: string
  variant: number
  currentGlyph?: GlyphRecord
  baseVariantGlyph?: GlyphRecord
  variantStatus: [boolean, boolean, boolean]
  charIndex: number
  totalChars: number
  strokeWidth: number
  nibStyle: NibStyle
  nibAngle: number
  showGuidelines: boolean
  showGhostLetter: boolean
  showOnionSkin: boolean
  onChangeStrokeWidth: (width: number) => void
  onChangeNibStyle: (nib: NibStyle) => void
  onChangeNibAngle: (angle: number) => void
  onToggleGhost: () => void
  onToggleOnion: () => void
  onSelectVariant: (variant: number) => void
  onSaveStrokes: (char: string, variant: number, strokes: StrokeData[]) => void
  onClearGlyph: (char: string, variant: number) => void
  onPrevChar: () => void
  onNextChar: () => void
  onNextStep: () => void
}

export function DrawingCanvas({
  char,
  variant,
  currentGlyph,
  baseVariantGlyph,
  variantStatus,
  charIndex,
  totalChars,
  strokeWidth,
  nibStyle,
  nibAngle,
  showGuidelines,
  showGhostLetter,
  showOnionSkin,
  onChangeStrokeWidth,
  onChangeNibStyle,
  onChangeNibAngle,
  onToggleGhost,
  onToggleOnion,
  onSelectVariant,
  onSaveStrokes,
  onClearGlyph,
  onPrevChar,
  onNextChar,
  onNextStep,
}: DrawingCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const onionCanvasRef = useRef<HTMLCanvasElement | null>(null)

  const [tool, setTool] = useState<DrawingTool>('pen')
  const [redoByKey, setRedoByKey] = useState<Record<string, StrokeData[][]>>({})
  const [isDrawing, setIsDrawing] = useState(false)

  const activeKey = `${char}::${variant}`
  const strokes = useMemo(
    () => (currentGlyph?.source === 'canvas' ? (currentGlyph.strokes ?? []) : []),
    [currentGlyph],
  )
  const redoStack = redoByKey[activeKey] ?? []

  const activeStrokeRef = useRef<StrokeData | null>(null)
  const lastPointTimeRef = useRef<number>(0)
  const lastPointPosRef = useRef<{ x: number; y: number } | null>(null)
  const strokesRef = useRef<StrokeData[]>(strokes)

  useEffect(() => {
    strokesRef.current = strokes
  }, [strokes])

  const redrawMainCanvas = useCallback(
    (strokeList: StrokeData[], liveStroke: StrokeData | null) => {
      const canvas = canvasRef.current
      if (!canvas) return
      const ctx = canvas.getContext('2d')
      if (!ctx) return

      const dpr = Math.min(2, window.devicePixelRatio || 1)
      const pixelSize = Math.round(LOGICAL_CANVAS_SIZE * dpr)
      if (canvas.width !== pixelSize || canvas.height !== pixelSize) {
        canvas.width = pixelSize
        canvas.height = pixelSize
      }

      const combined = liveStroke ? [...strokeList, liveStroke] : strokeList
      renderStrokesToCanvas(ctx, combined, LOGICAL_CANVAS_SIZE, pixelSize, '#141311', '#ffffff', true)
    },
    [],
  )

  useEffect(() => {
    redrawMainCanvas(strokes, activeStrokeRef.current)
  }, [strokes, redrawMainCanvas])

  // Draw onion-skin (Variant 1 overlay) when editing Variant 2 or 3
  useEffect(() => {
    const onion = onionCanvasRef.current
    if (!onion) return
    const ctx = onion.getContext('2d')
    if (!ctx) return

    const size = LOGICAL_CANVAS_SIZE
    if (onion.width !== size || onion.height !== size) {
      onion.width = size
      onion.height = size
    }
    ctx.clearRect(0, 0, size, size)

    if (!showOnionSkin || variant === 0 || !baseVariantGlyph) return
    if (baseVariantGlyph.source === 'canvas' && baseVariantGlyph.strokes?.length) {
      renderStrokesToCanvas(
        ctx,
        baseVariantGlyph.strokes,
        LOGICAL_CANVAS_SIZE,
        size,
        'rgba(37, 99, 235, 0.22)',
        'rgba(255, 255, 255, 0)',
        false,
      )
    }
  }, [showOnionSkin, variant, baseVariantGlyph])

  const toLogicalPoint = (event: React.PointerEvent<HTMLCanvasElement>): StrokePoint => {
    const canvas = canvasRef.current!
    const rect = canvas.getBoundingClientRect()
    const x = ((event.clientX - rect.left) / Math.max(1, rect.width)) * LOGICAL_CANVAS_SIZE
    const y = ((event.clientY - rect.top) / Math.max(1, rect.height)) * LOGICAL_CANVAS_SIZE

    let pressure = 0.5
    if (event.pointerType === 'pen' && event.pressure > 0) {
      pressure = Math.max(0.1, Math.min(1, event.pressure))
    } else {
      // Natural velocity-based pressure simulation for mouse & touch
      const now = performance.now()
      if (lastPointPosRef.current && lastPointTimeRef.current) {
        const dt = Math.max(4, now - lastPointTimeRef.current)
        const dist = Math.hypot(x - lastPointPosRef.current.x, y - lastPointPosRef.current.y)
        const speed = dist / dt // px per ms
        pressure = Math.max(0.25, Math.min(0.85, 0.78 - speed * 0.22))
      }
      lastPointTimeRef.current = now
      lastPointPosRef.current = { x, y }
    }

    return {
      x: Math.round(x * 10) / 10,
      y: Math.round(y * 10) / 10,
      pressure: Math.round(pressure * 100) / 100,
    }
  }

  const handlePointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0 && event.pointerType === 'mouse') return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)

    lastPointTimeRef.current = performance.now()
    lastPointPosRef.current = null
    const pt = toLogicalPoint(event)

    const newStroke: StrokeData = {
      points: [pt],
      width: tool === 'eraser' ? Math.max(24, strokeWidth * 1.5) : strokeWidth,
      tool,
      nib: tool === 'eraser' ? 'mono' : nibStyle,
      angle: nibAngle,
    }
    activeStrokeRef.current = newStroke
    setIsDrawing(true)
    redrawMainCanvas(strokesRef.current, newStroke)
  }

  const handlePointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!activeStrokeRef.current) return
    event.preventDefault()

    const nativeEvt = event.nativeEvent
    const coalesced =
      typeof nativeEvt.getCoalescedEvents === 'function' ? nativeEvt.getCoalescedEvents() : []
    const canvas = canvasRef.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()

    const addRawPoint = (clientX: number, clientY: number, rawPressure: number, pointerType: string) => {
      const x = ((clientX - rect.left) / Math.max(1, rect.width)) * LOGICAL_CANVAS_SIZE
      const y = ((clientY - rect.top) / Math.max(1, rect.height)) * LOGICAL_CANVAS_SIZE
      const pts = activeStrokeRef.current!.points
      const last = pts[pts.length - 1]
      if (last && Math.hypot(x - last.x, y - last.y) < 1.8) return

      let pressure = 0.5
      if (pointerType === 'pen' && rawPressure > 0) {
        pressure = Math.max(0.1, Math.min(1, rawPressure))
      } else if (last) {
        const now = performance.now()
        const dt = Math.max(4, now - lastPointTimeRef.current)
        const speed = Math.hypot(x - last.x, y - last.y) / dt
        pressure = Math.max(0.25, Math.min(0.85, last.pressure * 0.65 + (0.78 - speed * 0.22) * 0.35))
        lastPointTimeRef.current = now
      }

      pts.push({
        x: Math.round(x * 10) / 10,
        y: Math.round(y * 10) / 10,
        pressure: Math.round(pressure * 100) / 100,
      })
    }

    if (coalesced.length > 0) {
      for (const ce of coalesced) {
        addRawPoint(ce.clientX, ce.clientY, ce.pressure, ce.pointerType)
      }
    } else {
      addRawPoint(event.clientX, event.clientY, event.pressure, event.pointerType)
    }

    redrawMainCanvas(strokesRef.current, activeStrokeRef.current)
  }

  const finishStroke = useCallback(() => {
    const finished = activeStrokeRef.current
    if (!finished) return
    activeStrokeRef.current = null
    setIsDrawing(false)

    const updated = [...strokesRef.current, finished]
    setRedoByKey((prev) => ({ ...prev, [activeKey]: [] }))
    onSaveStrokes(char, variant, updated)
  }, [activeKey, char, variant, onSaveStrokes])

  const handleUndo = useCallback(() => {
    if (strokesRef.current.length === 0) return
    const previous = strokesRef.current
    const updated = previous.slice(0, -1)
    setRedoByKey((prev) => ({ ...prev, [activeKey]: [...(prev[activeKey] ?? []), previous] }))
    onSaveStrokes(char, variant, updated)
  }, [activeKey, char, variant, onSaveStrokes])

  const handleRedo = useCallback(() => {
    const stack = redoByKey[activeKey] ?? []
    if (stack.length === 0) return
    const restored = stack[stack.length - 1]
    setRedoByKey((prev) => ({ ...prev, [activeKey]: (prev[activeKey] ?? []).slice(0, -1) }))
    onSaveStrokes(char, variant, restored)
  }, [activeKey, char, variant, redoByKey, onSaveStrokes])

  const handleClear = useCallback(() => {
    if (strokesRef.current.length > 0) {
      const snapshot = strokesRef.current
      setRedoByKey((prev) => ({ ...prev, [activeKey]: [...(prev[activeKey] ?? []), snapshot] }))
    }
    activeStrokeRef.current = null
    onClearGlyph(char, variant)
  }, [activeKey, char, variant, onClearGlyph])

  // Keyboard shortcuts scoped so they never interfere while typing in inputs/textareas
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return
      }
      if (document.querySelector('dialog[open]')) return

      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault()
        if (event.shiftKey) handleRedo()
        else handleUndo()
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y') {
        event.preventDefault()
        handleRedo()
      } else if (!event.ctrlKey && !event.metaKey && !event.altKey) {
        if (event.key === '1') onSelectVariant(0)
        else if (event.key === '2') onSelectVariant(1)
        else if (event.key === '3') onSelectVariant(2)
        else if (event.key === 'ArrowLeft') onPrevChar()
        else if (event.key === 'ArrowRight') onNextChar()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [handleUndo, handleRedo, onSelectVariant, onPrevChar, onNextChar])

  const isPaperGlyph = currentGlyph?.source === 'paper' && Boolean(currentGlyph.rasterDataUrl)
  const codepointHex = `U+${char.codePointAt(0)?.toString(16).toUpperCase().padStart(4, '0') ?? '0000'}`

  return (
    <section className="studio-panel canvas-studio" aria-labelledby="canvas-panel-heading">
      <div className="canvas-top-bar">
        <div className="active-char-meta">
          <div className="char-badge-display" aria-hidden="true">
            {char}
          </div>
          <div>
            <h2 id="canvas-panel-heading" className="panel-title">
              Carácter «{char}»
            </h2>
            <p className="panel-subtitle">
              <span>{codepointHex}</span>
              <span aria-hidden="true"> · </span>
              <span>
                {charIndex + 1} de {totalChars}
              </span>
            </p>
          </div>
        </div>

        <div className="variant-switcher" role="group" aria-label="Variantes del carácter">
          {[0, 1, 2].map((vIdx) => (
            <button
              key={vIdx}
              type="button"
              className={`variant-pill ${variant === vIdx ? 'is-active' : ''} ${variantStatus[vIdx] ? 'has-data' : ''}`}
              aria-pressed={variant === vIdx}
              onClick={() => onSelectVariant(vIdx)}
            >
              <span>V{vIdx + 1}</span>
              <span className="pill-dot" aria-hidden="true" />
            </button>
          ))}
        </div>
      </div>

      <div className="canvas-stage-frame">
        <div className={`canvas-stage ${isDrawing ? 'is-drawing' : ''}`}>
          {showGuidelines && (
            <div className="canvas-guides" aria-hidden="true">
              <div className="guide-line guide-ascender">
                <span>Mayúsculas</span>
              </div>
              <div className="guide-line guide-xheight">
                <span>Altura x</span>
              </div>
              <div className="guide-line guide-baseline">
                <span>Línea base</span>
              </div>
            </div>
          )}

          {showGhostLetter && !isPaperGlyph && (
            <svg className="ghost-glyph-svg" viewBox="0 0 100 100" aria-hidden="true">
              <text
                x="50"
                y="78"
                textAnchor="middle"
                dominantBaseline="alphabetic"
                className="ghost-glyph-text"
              >
                {char}
              </text>
            </svg>
          )}

          <canvas
            ref={onionCanvasRef}
            className="onion-layer"
            aria-hidden="true"
          />

          {isPaperGlyph ? (
            <div className="paper-glyph-view">
              <img
                src={currentGlyph.rasterDataUrl}
                alt={`Glifo ${char} variante ${variant + 1} escaneado desde papel`}
                className="paper-glyph-img"
              />
              <div className="paper-glyph-banner">
                <span className="paper-badge">
                  <FileScan size={14} aria-hidden="true" />
                  Importado desde papel
                </span>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={handleClear}
                >
                  <RotateCcw size={14} aria-hidden="true" />
                  <span>Redibujar en lienzo</span>
                </button>
              </div>
            </div>
          ) : (
            <canvas
              ref={canvasRef}
              className="ink-canvas"
              role="img"
              aria-label={`Lienzo para dibujar el carácter ${char}, variante ${variant + 1} de 3`}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={finishStroke}
              onPointerCancel={finishStroke}
            />
          )}
        </div>
      </div>

      <div className="canvas-controls">
        <div className="tool-row" role="toolbar" aria-label="Herramientas de dibujo">
          <div className="tool-group">
            <button
              type="button"
              className={`tool-btn ${tool === 'pen' ? 'is-active' : ''}`}
              aria-pressed={tool === 'pen'}
              onClick={() => setTool('pen')}
              aria-label="Pluma"
            >
              <Pen size={16} aria-hidden="true" />
              <span>Pluma</span>
            </button>
            <button
              type="button"
              className={`tool-btn ${tool === 'eraser' ? 'is-active' : ''}`}
              aria-pressed={tool === 'eraser'}
              onClick={() => setTool('eraser')}
              aria-label="Borrador"
            >
              <Eraser size={16} aria-hidden="true" />
              <span>Borrador</span>
            </button>
          </div>

          <div className="tool-group" role="group" aria-label="Tipo de punta">
            {(
              [
                ['mono', 'Mono'],
                ['calligraphy', 'Caligráfica'],
                ['marker', 'Rotulador'],
              ] as const
            ).map(([style, label]) => (
              <button
                key={style}
                type="button"
                className={`chip ${nibStyle === style ? 'is-active' : ''}`}
                aria-pressed={nibStyle === style}
                onClick={() => {
                  setTool('pen')
                  onChangeNibStyle(style)
                }}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="tool-group">
            <button
              type="button"
              className={`icon-btn ${showGhostLetter ? 'is-active' : ''}`}
              aria-pressed={showGhostLetter}
              aria-label="Mostrar u ocultar letra guía fantasma"
              onClick={onToggleGhost}
            >
              <Eye size={17} aria-hidden="true" />
            </button>
            <button
              type="button"
              className={`icon-btn ${showOnionSkin ? 'is-active' : ''}`}
              aria-pressed={showOnionSkin}
              aria-label="Mostrar u ocultar papel cebolla de variante 1"
              onClick={onToggleOnion}
            >
              <Layers size={17} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={handleUndo}
              disabled={strokes.length === 0 || isPaperGlyph}
              aria-label="Deshacer trazo"
            >
              <Undo2 size={17} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={handleRedo}
              disabled={redoStack.length === 0 || isPaperGlyph}
              aria-label="Rehacer trazo"
            >
              <Redo2 size={17} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="icon-btn icon-btn-danger"
              onClick={handleClear}
              disabled={strokes.length === 0 && !isPaperGlyph}
              aria-label="Limpiar lienzo actual"
            >
              <Trash2 size={17} aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="sliders-row">
          <div className="slider-control">
            <label htmlFor="stroke-width-slider">
              Grosor <strong>{strokeWidth}px</strong>
            </label>
            <input
              id="stroke-width-slider"
              type="range"
              min={6}
              max={42}
              value={strokeWidth}
              onChange={(e) => onChangeStrokeWidth(Number(e.target.value))}
            />
          </div>

          {nibStyle !== 'mono' && (
            <div className="slider-control">
              <label htmlFor="nib-angle-slider">
                Ángulo de punta <strong>{nibAngle}°</strong>
              </label>
              <input
                id="nib-angle-slider"
                type="range"
                min={0}
                max={90}
                value={nibAngle}
                onChange={(e) => onChangeNibAngle(Number(e.target.value))}
              />
            </div>
          )}
        </div>

        <div className="nav-action-row">
          <button type="button" className="btn btn-secondary" onClick={onPrevChar}>
            <ChevronLeft size={17} aria-hidden="true" />
            <span>Anterior</span>
          </button>

          <button type="button" className="btn btn-outline" onClick={onNextChar}>
            <SkipForward size={16} aria-hidden="true" />
            <span>Siguiente letra</span>
          </button>

          <button type="button" className="btn btn-primary" onClick={onNextStep}>
            <span>{variant < 2 ? `Variante ${variant + 2}` : 'Continuar'}</span>
            <ChevronRight size={17} aria-hidden="true" />
          </button>
        </div>
      </div>
    </section>
  )
}
