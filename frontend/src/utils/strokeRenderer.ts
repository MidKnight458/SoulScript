import type { StrokeData, StrokePoint } from '../types/studio'

function catmullRomInterpolate(points: StrokePoint[], step = 2.0): StrokePoint[] {
  const n = points.length
  if (n <= 1) return points
  if (n === 2) {
    const dx = points[1].x - points[0].x
    const dy = points[1].y - points[0].y
    const dist = Math.hypot(dx, dy)
    const steps = Math.max(2, Math.ceil(dist / step))
    const out: StrokePoint[] = []
    for (let i = 0; i <= steps; i++) {
      const t = i / steps
      out.push({
        x: points[0].x + dx * t,
        y: points[0].y + dy * t,
        pressure: points[0].pressure + (points[1].pressure - points[0].pressure) * t,
      })
    }
    return out
  }

  const padded = [points[0], ...points, points[n - 1]]
  const out: StrokePoint[] = []

  for (let i = 1; i < padded.length - 2; i++) {
    const p0 = padded[i - 1]
    const p1 = padded[i]
    const p2 = padded[i + 1]
    const p3 = padded[i + 2]
    const segLen = Math.hypot(p2.x - p1.x, p2.y - p1.y)
    const steps = Math.max(2, Math.min(80, Math.ceil(segLen / step)))
    const limit = i === padded.length - 3 ? steps : steps - 1

    for (let s = 0; s <= limit; s++) {
      const t = s / steps
      const t2 = t * t
      const t3 = t2 * t
      const x =
        0.5 *
        (2 * p1.x +
          (-p0.x + p2.x) * t +
          (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
          (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3)
      const y =
        0.5 *
        (2 * p1.y +
          (-p0.y + p2.y) * t +
          (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
          (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3)
      const pressure = Math.max(
        0,
        Math.min(1, p1.pressure + (p2.pressure - p1.pressure) * t),
      )
      out.push({ x, y, pressure })
    }
  }
  return out
}

export function drawStroke(
  ctx: CanvasRenderingContext2D,
  stroke: StrokeData,
  scale: number,
  inkColor = '#141311',
  paperColor = '#ffffff',
): void {
  if (stroke.points.length === 0) return

  const isEraser = stroke.tool === 'eraser'
  const fillColor = isEraser ? paperColor : inkColor
  const baseRadius = Math.max(1, (stroke.width * scale) / 2)

  ctx.save()
  ctx.fillStyle = fillColor
  ctx.strokeStyle = fillColor
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  const sampled = catmullRomInterpolate(stroke.points, Math.max(1.2, stroke.width * 0.14))
  const angleRad = (-stroke.angle * Math.PI) / 180

  if (stroke.nib === 'calligraphy') {
    for (const pt of sampled) {
      const factor = 0.7 + 0.6 * pt.pressure
      const rx = Math.max(1, baseRadius * factor * 1.25)
      const ry = Math.max(0.8, baseRadius * factor * 0.4)
      ctx.beginPath()
      ctx.ellipse(pt.x * scale, pt.y * scale, rx, ry, angleRad, 0, Math.PI * 2)
      ctx.fill()
    }
  } else if (stroke.nib === 'marker') {
    for (const pt of sampled) {
      const factor = 0.85 + 0.3 * pt.pressure
      const rx = Math.max(1, baseRadius * factor * 1.15)
      const ry = Math.max(1, baseRadius * factor * 0.68)
      ctx.beginPath()
      ctx.ellipse(pt.x * scale, pt.y * scale, rx, ry, angleRad, 0, Math.PI * 2)
      ctx.fill()
    }
  } else {
    for (let i = 0; i < sampled.length; i++) {
      const pt = sampled[i]
      const factor = 0.65 + 0.7 * pt.pressure
      const r = Math.max(1, baseRadius * factor)
      const sx = pt.x * scale
      const sy = pt.y * scale

      ctx.beginPath()
      ctx.arc(sx, sy, r, 0, Math.PI * 2)
      ctx.fill()

      if (i > 0) {
        const prev = sampled[i - 1]
        ctx.lineWidth = r * 2
        ctx.beginPath()
        ctx.moveTo(prev.x * scale, prev.y * scale)
        ctx.lineTo(sx, sy)
        ctx.stroke()
      }
    }
  }

  ctx.restore()
}

export function renderStrokesToCanvas(
  ctx: CanvasRenderingContext2D,
  strokes: StrokeData[],
  logicalSize: number,
  pixelSize: number,
  inkColor = '#141311',
  paperColor = '#ffffff',
  clearBackground = true,
): void {
  const scale = pixelSize / logicalSize
  if (clearBackground) {
    ctx.fillStyle = paperColor
    ctx.fillRect(0, 0, pixelSize, pixelSize)
  }
  for (const stroke of strokes) {
    drawStroke(ctx, stroke, scale, inkColor, paperColor)
  }
}

export function generateStrokeThumbnail(
  strokes: StrokeData[],
  logicalSize: number,
  thumbSize = 96,
): string | undefined {
  if (typeof document === 'undefined' || strokes.length === 0) return undefined
  const canvas = document.createElement('canvas')
  canvas.width = thumbSize
  canvas.height = thumbSize
  const ctx = canvas.getContext('2d')
  if (!ctx) return undefined
  renderStrokesToCanvas(ctx, strokes, logicalSize, thumbSize, '#141311', '#ffffff', true)
  try {
    return canvas.toDataURL('image/png')
  } catch {
    return undefined
  }
}

export function hasVisibleInk(strokes: StrokeData[]): boolean {
  return strokes.some((s) => s.tool === 'pen' && s.points.length > 0)
}
