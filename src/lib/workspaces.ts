import { collides, verticalCompactor, type Compactor, type Layout, type LayoutItem } from 'react-grid-layout'
import { db, type GridItem, type WindowInstance, type WindowKind, type Workspace } from '../db/db'
import { withoutCloudTracking } from '../cloud/track'
import { WINDOW_TYPES } from '../windows/registry'
import { uid } from './date'

export const GRID_COLS = 24
export const GRID_ROWS = 28

/**
 * Limita a altura de cada janela individual ao tamanho máximo de 1 tela (GRID_ROWS),
 * mas permite empilhar janelas para baixo (y livre) gerando scroll quando passar de 1 tela.
 */
export function clampWindowMaxSize(layout: readonly GridItem[]): GridItem[] {
  return layout.map((item) => {
    const minH = Math.min(item.minH ?? 4, GRID_ROWS)
    const h = Math.max(minH, Math.min(item.h, GRID_ROWS))
    const y = Math.max(0, item.y)
    return { ...item, y, h, minH, maxH: GRID_ROWS }
  })
}

/**
 * Modo "Livre": a janela vai para onde você arrastar e as que estiverem no
 * caminho descem só o necessário. Nada sobe sozinho (buracos ficam onde você
 * deixou).
 *
 * Antes usávamos "preventCollision": qualquer posição que encostasse em outra
 * janela era recusada, então com a mesa cheia a janela travava no lugar.
 *
 * Para não acumular empurrões (que geravam buracos e sobreposições), a cada
 * movimento as outras janelas partem da posição que tinham quando o arraste
 * começou; só a janela arrastada usa a posição nova.
 */
export function createFreeCompactor() {
  let activeId: string | null = null
  let start = new Map<string, { x: number; y: number }>()

  const compactor: Compactor = {
    type: null,
    // A grade só posiciona a janela arrastada; quem resolve as colisões é o
    // compact() abaixo, empurrando as outras para baixo.
    allowOverlap: true,
    compact(layout: Layout): Layout {
      const items: LayoutItem[] = layout.map((l) => {
        const c = { ...l, moved: false }
        const s = c.i !== activeId ? start.get(c.i) : undefined
        if (s) {
          c.x = s.x
          c.y = s.y
        }
        return c
      })
      const active = items.find((c) => c.i === activeId)
      if (active) {
        active.h = Math.min(active.h, GRID_ROWS)
        active.y = Math.max(0, active.y)
      }
      const placed: LayoutItem[] = active ? [active] : []
      const others = items.filter((c) => c !== active).sort((a, b) => a.y - b.y || a.x - b.x)
      for (const c of others) {
        let hit: LayoutItem | undefined
        while ((hit = placed.find((p) => collides(p, c)))) c.y = hit.y + hit.h
        placed.push(c)
      }
      return items
    },
  }

  return {
    compactor,
    /** Chamar no início do arraste/redimensionamento. */
    begin(layout: Layout, id: string) {
      activeId = id
      start = new Map(layout.map((l) => [l.i, { x: l.x, y: l.y }]))
    },
    /** Chamar no fim (depois que a grade já calculou a posição final). */
    end() {
      activeId = null
      start = new Map()
    },
  }
}

export function hasOverlap(layout: readonly GridItem[]): boolean {
  for (let i = 0; i < layout.length; i++)
    for (let j = i + 1; j < layout.length; j++) if (collides(layout[i], layout[j])) return true
  return false
}

const strip = ({ i, x, y, w, h, minW, minH }: GridItem): GridItem => ({
  i,
  x,
  y,
  w,
  h: Math.min(h, GRID_ROWS),
  minW,
  minH,
  maxH: GRID_ROWS,
})

/** Junta as janelas no topo, sem buracos nem sobreposições. */
export async function organizeWorkspace(ws: Workspace) {
  const layout = clampWindowMaxSize(verticalCompactor.compact(ws.layout, GRID_COLS).map(strip))
  await db.workspaces.update(ws.id, { layout })
}

function win(kind: WindowKind, x: number, y: number, w?: number, h?: number): { window: WindowInstance; item: GridItem } {
  const t = WINDOW_TYPES[kind]
  const id = uid()
  const finalH = Math.min(h ?? t.size.h, GRID_ROWS)
  return {
    window: { id, kind },
    item: { i: id, x, y, w: w ?? t.size.w, h: finalH, minW: t.size.minW, minH: t.size.minH, maxH: GRID_ROWS },
  }
}

function build(name: string, order: number, parts: ReturnType<typeof win>[]): Workspace {
  return {
    id: uid(),
    name,
    order,
    windows: parts.map((p) => p.window),
    layout: parts.map((p) => p.item),
    snap: 'free',
    locked: false,
  }
}

function defaultPrincipalParts() {
  return [
    win('focus', 0, 0, 7, 13),
    win('youtube', 7, 0, 11, 13),
    win('today', 18, 0, 6, 13),
    win('habits', 0, 13, 10, 9),
    win('topics', 0, 22, 10, 6),
    win('journal', 10, 13, 7, 15),
    win('notes', 17, 13, 7, 15),
  ]
}

function defaultAnaliseParts() {
  return [win('stats', 0, 0, 14, 28), win('calendar', 14, 0, 10, 28)]
}

/** Cria os espaços de trabalho iniciais APENAS na primeira vez (quando o banco está vazio). */
export async function ensureDefaultWorkspaces() {
  await withoutCloudTracking(() =>
    db.transaction('rw', db.workspaces, async () => {
      if ((await db.workspaces.count()) > 0) return
      await db.workspaces.bulkAdd([
        build('Principal', 0, defaultPrincipalParts()),
        build('Análise', 1, defaultAnaliseParts()),
      ])
    }),
  )
}

export interface WorkspacePresetSlot {
  kind: WindowKind
  x: number
  y: number
  w: number
  h: number
}

export interface WorkspacePreset {
  id: string
  name: string
  icon: string
  description: string
  slots: WorkspacePresetSlot[]
}

/** Modelos de apresentação de tela (estilo Unity / Photoshop), encaixados exatamente na grade 24×28. */
export const WORKSPACE_PRESETS: WorkspacePreset[] = [
  {
    id: 'station-4col',
    name: 'Estação 4 Colunas',
    icon: '🖥',
    description: 'Hoje na esquerda, Foco + Diário, Notas + Hábitos no centro e YouTube + Calendário na direita',
    slots: [
      { kind: 'today', x: 0, y: 0, w: 4, h: 28 },
      { kind: 'focus', x: 4, y: 0, w: 5, h: 17 },
      { kind: 'journal', x: 4, y: 17, w: 5, h: 11 },
      { kind: 'notes', x: 9, y: 0, w: 7, h: 10 },
      { kind: 'habits', x: 9, y: 10, w: 7, h: 18 },
      { kind: 'youtube', x: 16, y: 0, w: 8, h: 15 },
      { kind: 'calendar', x: 16, y: 15, w: 8, h: 13 },
    ],
  },
  {
    id: 'deep-focus',
    name: 'Foco Profundo',
    icon: '🎯',
    description: 'Foco + YouTube na esquerda, Notas em tela cheia no centro e Hoje/Diário à direita',
    slots: [
      { kind: 'focus', x: 0, y: 0, w: 7, h: 15 },
      { kind: 'youtube', x: 0, y: 15, w: 7, h: 13 },
      { kind: 'notes', x: 7, y: 0, w: 10, h: 28 },
      { kind: 'today', x: 17, y: 0, w: 7, h: 14 },
      { kind: 'journal', x: 17, y: 14, w: 7, h: 14 },
    ],
  },
  {
    id: 'planning',
    name: 'Planejamento',
    icon: '📅',
    description: 'Calendário + Hábitos na esquerda e Diário + Hoje na direita',
    slots: [
      { kind: 'calendar', x: 0, y: 0, w: 14, h: 16 },
      { kind: 'habits', x: 0, y: 16, w: 14, h: 12 },
      { kind: 'journal', x: 14, y: 0, w: 10, h: 16 },
      { kind: 'today', x: 14, y: 16, w: 10, h: 12 },
    ],
  },
  {
    id: 'command',
    name: 'Comando Completo',
    icon: '⚡',
    description: 'Visão 360° com Foco, YouTube, Hoje, Hábitos, Tópicos, Diário e Notas',
    slots: [
      { kind: 'focus', x: 0, y: 0, w: 7, h: 13 },
      { kind: 'youtube', x: 7, y: 0, w: 11, h: 13 },
      { kind: 'today', x: 18, y: 0, w: 6, h: 13 },
      { kind: 'habits', x: 0, y: 13, w: 10, h: 9 },
      { kind: 'topics', x: 0, y: 22, w: 10, h: 6 },
      { kind: 'journal', x: 10, y: 13, w: 7, h: 15 },
      { kind: 'notes', x: 17, y: 13, w: 7, h: 15 },
    ],
  },
  {
    id: 'review',
    name: 'Revisão & Análise',
    icon: '📊',
    description: 'Gráficos em altura total à esquerda, Calendário + Hábitos à direita',
    slots: [
      { kind: 'stats', x: 0, y: 0, w: 13, h: 28 },
      { kind: 'calendar', x: 13, y: 0, w: 11, h: 15 },
      { kind: 'habits', x: 13, y: 15, w: 11, h: 13 },
    ],
  },
]

function partsFromPreset(preset: WorkspacePreset) {
  return preset.slots.map((s) => win(s.kind, s.x, s.y, s.w, s.h))
}

/** Aplica um modelo de tela ao espaço de trabalho atual (mantendo o nome e dados). */
export async function applyWorkspacePreset(ws: Workspace, preset: WorkspacePreset) {
  const parts = partsFromPreset(preset)
  await db.workspaces.update(ws.id, {
    windows: parts.map((p) => p.window),
    layout: parts.map((p) => p.item),
    locked: false,
  })
}

/** Cria uma nova aba de espaço de trabalho já montada a partir de um modelo. */
export async function createWorkspaceFromPreset(preset: WorkspacePreset) {
  const all = await db.workspaces.toArray()
  const order = all.reduce((m, w) => Math.max(m, w.order), -1) + 1
  const ws = build(preset.name, order, partsFromPreset(preset))
  await db.workspaces.add(ws)
  return ws.id
}

/** Restaura o layout padrão do espaço de trabalho atual (só quando o usuário pedir no botão). */
export async function resetWorkspaceToDefault(ws: Workspace) {
  const parts = ws.name === 'Análise' ? defaultAnaliseParts() : defaultPrincipalParts()
  await db.workspaces.update(ws.id, {
    windows: parts.map((p) => p.window),
    layout: parts.map((p) => p.item),
  })
}

export async function addWindow(ws: Workspace, kind: WindowKind) {
  const bottom = ws.layout.reduce((m, l) => Math.max(m, l.y + l.h), 0)
  const part = win(kind, 0, bottom)
  await db.workspaces.update(ws.id, {
    windows: [...ws.windows, part.window],
    layout: [...ws.layout, part.item],
  })
}

export async function removeWindow(ws: Workspace, id: string) {
  await db.workspaces.update(ws.id, {
    windows: ws.windows.filter((w) => w.id !== id),
    layout: ws.layout.filter((l) => l.i !== id),
  })
}

export async function createWorkspace(name: string) {
  const all = await db.workspaces.toArray()
  const ws = build(name, all.reduce((m, w) => Math.max(m, w.order), -1) + 1, [])
  await db.workspaces.add(ws)
  return ws.id
}
