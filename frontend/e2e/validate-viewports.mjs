import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const BASE_URL = process.env.E2E_BASE_URL || 'http://127.0.0.1:10099'
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR || ''
const CHROMIUM_CANDIDATES = [
  process.env.CHROMIUM_PATH,
  '/usr/bin/chromium-browser',
  '/usr/bin/chromium',
  '/snap/bin/chromium',
  '/usr/bin/google-chrome',
].filter(Boolean)

function findChromium() {
  for (const candidate of CHROMIUM_CANDIDATES) {
    if (candidate && fs.existsSync(candidate)) return candidate
  }
  throw new Error(`No Chromium binary found in: ${CHROMIUM_CANDIDATES.join(', ')}`)
}

const VIEWPORTS = [
  { name: 'phone-320', width: 320, height: 568, touch: true, colorScheme: 'light' },
  { name: 'phone-390', width: 390, height: 844, touch: true, colorScheme: 'light' },
  { name: 'tablet-768', width: 768, height: 1024, touch: true, colorScheme: 'light' },
  { name: 'tablet-1024', width: 1024, height: 768, touch: false, colorScheme: 'dark' },
  { name: 'desktop-1440-light', width: 1440, height: 900, touch: false, colorScheme: 'light' },
  { name: 'desktop-1440-dark', width: 1440, height: 900, touch: false, colorScheme: 'dark' },
  { name: 'ultrawide-2560', width: 2560, height: 1080, touch: false, colorScheme: 'light' },
  { name: 'ultrawide-3440', width: 3440, height: 1440, touch: false, colorScheme: 'dark' },
]

async function drawTriangleOnCanvas(page) {
  const canvas = page.locator('canvas.ink-canvas')
  await canvas.waitFor({ state: 'visible' })
  const box = await canvas.boundingBox()
  assert(box && box.width > 120 && box.height > 120, 'Canvas bounding box too small')

  const x1 = box.x + box.width * 0.25
  const y1 = box.y + box.height * 0.76
  const x2 = box.x + box.width * 0.5
  const y2 = box.y + box.height * 0.19
  const x3 = box.x + box.width * 0.75
  const y3 = box.y + box.height * 0.76

  await page.mouse.move(x1, y1)
  await page.mouse.down()
  await page.mouse.move(x2, y2, { steps: 10 })
  await page.mouse.move(x3, y3, { steps: 10 })
  await page.mouse.up()

  await page.mouse.move(box.x + box.width * 0.35, box.y + box.height * 0.55)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.65, box.y + box.height * 0.55, { steps: 6 })
  await page.mouse.up()
}

async function main() {
  if (SHOT_DIR) fs.mkdirSync(SHOT_DIR, { recursive: true })

  const executablePath = findChromium()
  console.log(`Launching Chromium from ${executablePath} against ${BASE_URL}`)

  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  })

  try {
    // 1. Validate responsive layout across all 8 form factors & themes
    for (const vp of VIEWPORTS) {
      const context = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
        hasTouch: vp.touch,
        colorScheme: vp.colorScheme,
      })
      const page = await context.newPage()
      const errors = []
      page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`))
      page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`)
      })

      await page.goto(BASE_URL, { waitUntil: 'networkidle' })
      await page.locator('h1').waitFor({ state: 'visible' })

      const metrics = await page.evaluate(() => {
        const docEl = document.documentElement
        const header = document.querySelector('header.studio-header')
        const canvas = document.querySelector('canvas.ink-canvas')
        const overflow = docEl.scrollWidth - window.innerWidth
        const headerH = header ? header.getBoundingClientRect().height : 0
        const canvasBox = canvas ? canvas.getBoundingClientRect() : null
        return {
          scrollWidth: docEl.scrollWidth,
          innerWidth: window.innerWidth,
          overflow,
          headerH,
          canvasW: canvasBox?.width ?? 0,
          canvasH: canvasBox?.height ?? 0,
        }
      })

      assert.equal(errors.length, 0, `[${vp.name}] Unexpected browser/CSP errors: ${errors.join('; ')}`)
      assert(
        metrics.overflow <= 1,
        `[${vp.name}] Horizontal overflow detected: scrollWidth=${metrics.scrollWidth} > innerWidth=${metrics.innerWidth}`,
      )
      assert(
        metrics.canvasW >= 200 && metrics.canvasH >= 200,
        `[${vp.name}] Canvas not properly sized: ${metrics.canvasW}x${metrics.canvasH}`,
      )

      if (vp.name === 'phone-390') {
        // Test mobile tabs switch cleanly
        await page.getByRole('button', { name: /Caracteres/i }).click()
        await page.getByRole('button', { name: 'Carácter Ñ, 0 de 3 variantes listas', exact: true }).waitFor({ state: 'visible' })
        await page.getByRole('button', { name: /Espécimen/i }).click()
        await page.locator('#specimen-textarea').waitFor({ state: 'visible' })
        await page.getByRole('button', { name: /Lienzo/i }).click()
      }

      if (vp.name === 'tablet-768') {
        // Test native <dialog> drawer opens cleanly on tablet
        await page.getByRole('button', { name: 'Abrir mapa de caracteres' }).click()
        await page.locator('#glyph-drawer[open]').waitFor({ state: 'visible' })
        await page.getByRole('button', { name: 'Cerrar mapa de caracteres' }).click()
      }

      if (SHOT_DIR && ['phone-390', 'tablet-768', 'desktop-1440-light', 'desktop-1440-dark', 'ultrawide-2560'].includes(vp.name)) {
        await page.screenshot({ path: path.join(SHOT_DIR, `${vp.name}.png`), fullPage: false })
      }

      console.log(`PASS viewport ${vp.name} (${vp.width}x${vp.height}, ${vp.colorScheme}) — overflow=${metrics.overflow}px, canvas=${Math.round(metrics.canvasW)}px`)
      await context.close()
    }

    // 2. End-to-End Interactive User Journey + IndexedDB Persistence + Paper PDF + Concurrent Users
    const ctx1 = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const p1 = await ctx1.newPage()
    const p2 = await ctx2.newPage()
    const e2eErrors = []
    for (const p of [p1, p2]) {
      p.on('pageerror', (e) => e2eErrors.push(e.message))
      p.on('console', (m) => {
        if (m.type() === 'error') e2eErrors.push(m.text())
      })
    }

    await Promise.all([
      p1.goto(BASE_URL, { waitUntil: 'networkidle' }),
      p2.goto(BASE_URL, { waitUntil: 'networkidle' }),
    ])

    // User 1 draws 'A' (V1 + V2) and 'ñ' (V1)
    await drawTriangleOnCanvas(p1)
    await p1.getByRole('button', { name: 'V2' }).first().click()
    await drawTriangleOnCanvas(p1)
    await p1.getByRole('button', { name: 'Carácter ñ, 0 de 3 variantes listas', exact: true }).click()
    await drawTriangleOnCanvas(p1)

    // User 2 draws 'B' (V1) in parallel isolated browser context
    await p2.getByRole('button', { name: 'Carácter B, 0 de 3 variantes listas', exact: true }).click()
    await drawTriangleOnCanvas(p2)

    // Wait briefly for debounced IndexedDB persistence
    await p1.waitForTimeout(500)

    // Both users compile simultaneously!
    await Promise.all([
      p1.getByRole('button', { name: 'Compilar' }).click(),
      p2.getByRole('button', { name: 'Compilar' }).click(),
    ])

    await Promise.all([
      p1.getByText('En vivo').waitFor({ state: 'visible', timeout: 30000 }),
      p2.getByText('En vivo').waitFor({ state: 'visible', timeout: 30000 }),
    ])

    // Verify "MiLetra" never appears anywhere on the page
    const pageText = await p1.evaluate(() => document.body.innerText)
    assert(!pageText.includes('MiLetra'), 'Legacy name "MiLetra" must not appear in UI')

    // Verify User 1 sees 3 glyphs compiled while User 2 sees 1 glyph (zero cross-user interference!)
    await p1.getByText(/3 glifos \(1 variantes\)/).waitFor({ state: 'visible' })
    await p2.getByText(/1 glifos \(0 variantes\)/).waitFor({ state: 'visible' })

    // Type comparison string mixing system serif "E" with compiled handwritten "A" side-by-side
    await p1.locator('#specimen-textarea').fill('EA EAAA\nEjemplo solo hice AAAA')
    await p1.waitForTimeout(150)

    if (SHOT_DIR) {
      await p1.screenshot({ path: path.join(SHOT_DIR, 'desktop-1440-compiled.png'), fullPage: false })
    }

    // Verify IndexedDB survives full reload on User 1
    await p1.reload({ waitUntil: 'networkidle' })
    await p1.getByRole('button', { name: 'Carácter A, 2 de 3 variantes listas', exact: true }).waitFor({ state: 'visible' })
    await p1.getByRole('button', { name: 'Carácter ñ, 1 de 3 variantes listas', exact: true }).waitFor({ state: 'visible' })

    // Verify Paper Scanner modal & live PDF download endpoint
    await p1.getByRole('button', { name: /Modo Papel/i }).click()
    const pdfHref = await p1.getByRole('link', { name: /Descargar plantilla PDF/i }).getAttribute('href')
    assert(pdfHref && pdfHref.includes('/api/sheet/template.pdf'))
    const pdfResp = await ctx1.request.get(`${BASE_URL}${pdfHref}`)
    assert.equal(pdfResp.status(), 200)
    assert.equal(pdfResp.headers()['content-type'], 'application/pdf')
    if (SHOT_DIR) {
      await p1.waitForTimeout(220)
      await p1.screenshot({ path: path.join(SHOT_DIR, 'paper-scanner-modal.png'), fullPage: false })
    }
    await p1.getByRole('button', { name: 'Cerrar ventana' }).click()

    // Verify Settings modal dark-mode toggle updates <meta name="color-scheme">
    await p1.getByRole('button', { name: /Ajustes/i }).click()
    await p1.getByRole('button', { name: 'Oscuro' }).click()
    const metaScheme = await p1.locator('meta[name="color-scheme"]').getAttribute('content')
    assert.equal(metaScheme, 'dark')

    assert.equal(e2eErrors.length, 0, `E2E browser/CSP errors: ${e2eErrors.join('; ')}`)
    console.log('PASS E2E flow: real canvas strokes, concurrent multi-user compile, live FontFace, IndexedDB reload, Paper PDF, dark mode toggle — 0 console/CSP errors!')

    await ctx1.close()
    await ctx2.close()
  } finally {
    await browser.close()
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
