/**
 * Paleta global unificada do Bullet Point (Tópicos, Eventos e Cores oficiais do Google Calendar).
 * Cada tópico ou evento recebe uma cor e a mantém consistente em todas as janelas e gráficos.
 */
export interface PaletteColor {
  hex: string
  name: string
}

export const PALETTE_COLORS: PaletteColor[] = [
  { hex: '#3987e5', name: 'Azul' },
  { hex: '#039be5', name: 'Pavão' },
  { hex: '#3f51b5', name: 'Mirtilo' },
  { hex: '#7986cb', name: 'Lavanda' },
  { hex: '#9085e9', name: 'Violeta' },
  { hex: '#8e24aa', name: 'Uva' },
  { hex: '#d55181', name: 'Magenta' },
  { hex: '#e67c73', name: 'Flamingo' },
  { hex: '#e66767', name: 'Coral' },
  { hex: '#d50000', name: 'Tomate' },
  { hex: '#f4511e', name: 'Tangerina' },
  { hex: '#d95926', name: 'Laranja' },
  { hex: '#f6bf26', name: 'Banana' },
  { hex: '#c98500', name: 'Âmbar' },
  { hex: '#33b679', name: 'Sálvia' },
  { hex: '#199e70', name: 'Água' },
  { hex: '#0ca30c', name: 'Verde' },
  { hex: '#0b8043', name: 'Manjericão' },
  { hex: '#616161', name: 'Grafite' },
]

export const TOPIC_COLORS: string[] = PALETTE_COLORS.map((c) => c.hex)

export function colorNameFor(hex: string): string {
  const norm = hex.trim().toLowerCase()
  return PALETTE_COLORS.find((c) => c.hex === norm)?.name ?? (norm ? `Personalizada (${hex})` : 'Padrão / Tópico')
}

export const NEUTRAL = '#898781'

export const CHART = {
  surface: '#1a1a19',
  text: '#f0efec',
  textSecondary: '#c3c2b7',
  muted: '#898781',
  grid: '#2c2c2a',
  baseline: '#383835',
  series: '#3987e5',
  good: '#0ca30c',
  warning: '#fab219',
  critical: '#d03b3b',
}
