import { useCallback, useRef, useState } from 'react'
import { compileFontApi } from '../services/api'
import type { CompileFontResponse, FontFormat, FontSettings, GlyphRecord } from '../types/studio'

const PREVIEW_FONT_FAMILY = 'SoulScriptLivePreview'

export function useFontCompiler() {
  const [compiling, setCompiling] = useState(false)
  const [compiled, setCompiled] = useState<CompileFontResponse | null>(null)
  const [previewReady, setPreviewReady] = useState(false)
  const [previewFontVersion, setPreviewFontVersion] = useState(0)
  const activeFontFaceRef = useRef<FontFace | null>(null)
  const activeBlobUrlRef = useRef<string | null>(null)

  const compile = useCallback(async (glyphs: GlyphRecord[], settings: FontSettings) => {
    if (glyphs.length === 0) {
      throw new Error('Dibuja o escanea al menos un carácter antes de compilar tu tipografía.')
    }

    setCompiling(true)
    try {
      const response = await compileFontApi(glyphs, settings)

      // Prefer woff2 -> otf -> ttf for browser FontFace preview
      const previewArtifact =
        response.artifacts.woff2 ?? response.artifacts.otf ?? response.artifacts.ttf
      const base64Data = previewArtifact?.data_base64 ?? response.font_file
      const mime = previewArtifact?.mime_type ?? 'font/otf'

      // Cleanly remove previous FontFace & object URL so stale cached glyphs never linger!
      if (activeFontFaceRef.current && typeof document !== 'undefined' && 'fonts' in document) {
        document.fonts.delete(activeFontFaceRef.current)
        activeFontFaceRef.current = null
      }
      if (activeBlobUrlRef.current) {
        URL.revokeObjectURL(activeBlobUrlRef.current)
        activeBlobUrlRef.current = null
      }

      if (typeof FontFace !== 'undefined' && typeof document !== 'undefined' && 'fonts' in document) {
        const binary = atob(base64Data)
        const bytes = new Uint8Array(binary.length)
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
        const blob = new Blob([bytes], { type: mime })
        const blobUrl = URL.createObjectURL(blob)
        activeBlobUrlRef.current = blobUrl

        const face = new FontFace(PREVIEW_FONT_FAMILY, `url(${blobUrl})`)
        await face.load()
        document.fonts.add(face)
        activeFontFaceRef.current = face
      }

      setCompiled(response)
      setPreviewReady(true)
      setPreviewFontVersion((v) => v + 1)
      return response
    } finally {
      setCompiling(false)
    }
  }, [])

  const downloadFormat = useCallback(
    (format: FontFormat) => {
      if (!compiled) return false
      const artifact = compiled.artifacts[format]
      if (!artifact) return false

      const binary = atob(artifact.data_base64)
      const bytes = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
      const blob = new Blob([bytes], { type: artifact.mime_type })
      const url = URL.createObjectURL(blob)

      const link = document.createElement('a')
      link.href = url
      link.download = artifact.filename
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
      window.setTimeout(() => URL.revokeObjectURL(url), 5000)
      return true
    },
    [compiled],
  )

  return {
    compiling,
    compiled,
    previewReady,
    previewFontFamily: PREVIEW_FONT_FAMILY,
    previewFontVersion,
    compile,
    downloadFormat,
  }
}
