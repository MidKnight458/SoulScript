import type { CharsetPreset } from '../types/studio'

export interface CharacterGroup {
  id: 'upper' | 'lower' | 'digits' | 'symbols'
  label: string
  shortLabel: string
  chars: string[]
}

export const UPPERCASE_BASIC = Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ')
export const UPPERCASE_SPANISH = ['Ñ', 'Á', 'É', 'Í', 'Ó', 'Ú', 'Ü']
export const LOWERCASE_BASIC = Array.from('abcdefghijklmnopqrstuvwxyz')
export const LOWERCASE_SPANISH = ['ñ', 'á', 'é', 'í', 'ó', 'ú', 'ü']
export const DIGITS = Array.from('0123456789')
export const PUNCTUATION_ESSENTIAL = ['.', ',', '!', '?', '-']
export const PUNCTUATION_SPANISH = [
  '.', ',', '!', '¡', '?', '¿', '-', ':', ';', "'", '"', '(', ')', '@',
]
export const PUNCTUATION_COMPLETE = [
  '.', ',', '!', '¡', '?', '¿', '-', ':', ';', "'", '"',
  '(', ')', '[', ']', '{', '}', '+', '=', '/', '*',
  '@', '&', '%', '$', '#', '<', '>', '_', '^',
]

export const CHARSET_PRESETS: Record<
  CharsetPreset,
  {
    label: string
    description: string
    groups: CharacterGroup[]
    chars: string[]
  }
> = {
  esencial: {
    label: 'Esencial',
    description: 'Mayúsculas, minúsculas, Ñ/ñ, números y puntuación básica',
    groups: [
      { id: 'upper', label: 'Mayúsculas', shortLabel: 'A–Z', chars: [...UPPERCASE_BASIC, 'Ñ'] },
      { id: 'lower', label: 'Minúsculas', shortLabel: 'a–z', chars: [...LOWERCASE_BASIC, 'ñ'] },
      { id: 'digits', label: 'Números', shortLabel: '0–9', chars: DIGITS },
      { id: 'symbols', label: 'Puntuación', shortLabel: '.,!?', chars: PUNCTUATION_ESSENTIAL },
    ],
    chars: [...UPPERCASE_BASIC, 'Ñ', ...LOWERCASE_BASIC, 'ñ', ...DIGITS, ...PUNCTUATION_ESSENTIAL],
  },
  espanol: {
    label: 'Español completo',
    description: 'Alfabeto completo con acentos (áéíóúü), Ñ/ñ, ¡ ¿ y signos frecuentes',
    groups: [
      { id: 'upper', label: 'Mayúsculas', shortLabel: 'A–Ü', chars: [...UPPERCASE_BASIC, ...UPPERCASE_SPANISH] },
      { id: 'lower', label: 'Minúsculas', shortLabel: 'a–ü', chars: [...LOWERCASE_BASIC, ...LOWERCASE_SPANISH] },
      { id: 'digits', label: 'Números', shortLabel: '0–9', chars: DIGITS },
      { id: 'symbols', label: 'Signos', shortLabel: '¡¿@', chars: PUNCTUATION_SPANISH },
    ],
    chars: [
      ...UPPERCASE_BASIC,
      ...UPPERCASE_SPANISH,
      ...LOWERCASE_BASIC,
      ...LOWERCASE_SPANISH,
      ...DIGITS,
      ...PUNCTUATION_SPANISH,
    ],
  },
  completo: {
    label: 'Estudio completo',
    description: 'Todos los caracteres españoles más operadores matemáticos y símbolos',
    groups: [
      { id: 'upper', label: 'Mayúsculas', shortLabel: 'A–Ü', chars: [...UPPERCASE_BASIC, ...UPPERCASE_SPANISH] },
      { id: 'lower', label: 'Minúsculas', shortLabel: 'a–ü', chars: [...LOWERCASE_BASIC, ...LOWERCASE_SPANISH] },
      { id: 'digits', label: 'Números', shortLabel: '0–9', chars: DIGITS },
      { id: 'symbols', label: 'Símbolos', shortLabel: '#&%', chars: PUNCTUATION_COMPLETE },
    ],
    chars: [
      ...UPPERCASE_BASIC,
      ...UPPERCASE_SPANISH,
      ...LOWERCASE_BASIC,
      ...LOWERCASE_SPANISH,
      ...DIGITS,
      ...PUNCTUATION_COMPLETE,
    ],
  },
}

export const SPECIMEN_PRESETS: Array<{ id: string; label: string; text: string }> = [
  {
    id: 'pangrama',
    label: 'Pangrama ES',
    text: 'El veloz murciélago hindú comía feliz cardillo y kiwi.\nLa cigüeña tocaba el saxofón detrás del palenque de paja.\n¡Hola Mundo! 1234567890 ¿Qué tal?',
  },
  {
    id: 'repeticion',
    label: 'Test orgánico (calt)',
    text: 'casa banana mañana llama perro amarillo\naaaaa eeeee ooooo sssss\nCada letra repetida respira con un trazo distinto.',
  },
  {
    id: 'nota',
    label: 'Nota personal',
    text: 'Querido diario,\nHoy digitalicé mi propia letra a mano con SoulScript.\nSe siente tan natural como escribir en papel.',
  },
  {
    id: 'poster',
    label: 'Titular',
    text: 'SOULSCRIPT\nTipografía con alma\n2026',
  },
]

export const LOGICAL_CANVAS_SIZE = 500
