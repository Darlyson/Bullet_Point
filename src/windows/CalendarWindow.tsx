import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, type Bullet, type BulletType, type DailyMood, type FocusRating, type FocusSession, type Topic } from '../db/db'
import {
  addDays,
  dateLong,
  formatMinutes,
  onSelectCalendarDate,
  openNoteByTitle,
  parseISODate,
  selectJournalDate,
  timeLabel,
  toISODate,
  uid,
  useToday,
} from '../lib/date'
import { TopicSelect, TopicTag, useTopics } from '../components/topics'
import { inTopic, useTopicFilter } from '../topics/context'
import { syncNow as syncGoogleNow, useGoogleStatus } from '../google/store'
import { IconClose } from './YouTubeIcons'
import type { WindowProps } from './types'

type CalView = 'month' | 'week' | 'agenda'
type RepeatMode = 'none' | 'weekly' | 'monthly'

interface CalLayers {
  events: boolean
  tasks: boolean
  focus: boolean
  mood: boolean
}

const DEFAULT_LAYERS: CalLayers = { events: true, tasks: true, focus: true, mood: true }
const WEEKDAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']
const HOURS = Array.from({ length: 24 }, (_, i) => i) // 00:00 → 23:00
const HOUR_H = 60
const MIN_WEEK_DAY_W = 105
const monthFmt = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' })

const MOOD_EMOJI: Record<DailyMood, string> = {
  great: '😄',
  good: '🙂',
  ok: '😐',
  low: '😫',
}

const FOCUS_RATING_LABEL: Record<FocusRating, string> = {
  focused: '🎯 Focado',
  ok: '😐 Médio',
  distracted: '😵 Distraído',
}

type WeekBlockItem =
  | { kind: 'event'; id: string; startMin: number; endMin: number; ev: Bullet }
  | { kind: 'focus'; id: string; startMin: number; endMin: number; session: FocusSession; topic: Topic }

interface PositionedWeekBlock {
  item: WeekBlockItem
  col: number
  cols: number
}

/** Algoritmo estilo Google Calendar: agrupa blocos sobrepostos e distribui lado a lado em colunas. */
function layoutDayBlocks(items: WeekBlockItem[]): PositionedWeekBlock[] {
  if (items.length === 0) return []
  const sorted = [...items].sort(
    (a, b) => a.startMin - b.startMin || b.endMin - b.startMin - (a.endMin - a.startMin),
  )
  const result: PositionedWeekBlock[] = []
  let cluster: { item: WeekBlockItem; col: number }[] = []
  let colEnds: number[] = []
  let clusterEnd = -1

  const flush = () => {
    if (cluster.length === 0) return
    const cols = colEnds.length
    for (const c of cluster) result.push({ item: c.item, col: c.col, cols })
    cluster = []
    colEnds = []
    clusterEnd = -1
  }

  for (const item of sorted) {
    const effEnd = Math.max(item.endMin, item.startMin + 15)
    if (cluster.length > 0 && item.startMin >= clusterEnd) {
      flush()
    }
    let col = colEnds.findIndex((end) => end <= item.startMin)
    if (col === -1) {
      col = colEnds.length
      colEnds.push(effEnd)
    } else {
      colEnds[col] = effEnd
    }
    cluster.push({ item, col })
    if (effEnd > clusterEnd) clusterEnd = effEnd
  }
  flush()
  return result
}

function monthCells(year: number, month: number): { iso: string; day: number; inMonth: boolean }[] {
  const first = new Date(year, month, 1)
  const startDow = first.getDay()
  const start = new Date(year, month, 1 - startDow)
  const cells: { iso: string; day: number; inMonth: boolean }[] = []
  for (let i = 0; i < 42; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)
    cells.push({
      iso: toISODate(d),
      day: d.getDate(),
      inMonth: d.getMonth() === month,
    })
  }
  return cells
}

function weekDaysOf(iso: string, count = 7): { iso: string; day: number; dow: number }[] {
  const d = parseISODate(iso)
  const start =
    count >= 7
      ? new Date(d.getFullYear(), d.getMonth(), d.getDate() - d.getDay())
      : new Date(d.getFullYear(), d.getMonth(), d.getDate() - Math.floor((count - 1) / 2))
  return Array.from({ length: count }, (_, i) => {
    const cur = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)
    return { iso: toISODate(cur), day: cur.getDate(), dow: cur.getDay() }
  })
}

function timeToMinutes(hhmm?: string): number | null {
  if (!hhmm) return null
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm)
  if (!m) return null
  return Number(m[1]) * 60 + Number(m[2])
}

function minutesToHHMM(totalMin: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMin)))
  return `${String(Math.floor(clamped / 60)).padStart(2, '0')}:${String(clamped % 60).padStart(2, '0')}`
}

function sessionTimeRange(s: FocusSession): {
  startMin: number
  endMin: number
  startHHMM: string
  endHHMM: string
} {
  const start = new Date(s.startedAt)
  const startMin = start.getHours() * 60 + start.getMinutes()
  const durMin = Math.max(1, Math.round(s.durationSec / 60))
  const endMin = Math.min(24 * 60, startMin + durMin)
  return {
    startMin,
    endMin,
    startHHMM: minutesToHHMM(startMin),
    endHHMM: minutesToHHMM(endMin),
  }
}

function normLabel(s?: string): string {
  return (s ?? '').trim().toLowerCase()
}

function renderWikiText(text: string): ReactNode {
  if (!text.includes('[[')) return text
  const parts: ReactNode[] = []
  const re = /\[\[([^\]]+)\]\]/g
  let last = 0
  let key = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) parts.push(text.slice(last, m.index))
    const noteTitle = m[1].trim()
    parts.push(
      <button
        key={key++}
        type="button"
        className="md-wikilink"
        onClick={(e) => {
          e.stopPropagation()
          openNoteByTitle(noteTitle)
        }}
        title={`Abrir nota "${noteTitle}" na janela Notas`}
      >
        {noteTitle}
      </button>,
    )
    last = m.index + m[0].length
  }
  if (last < text.length) parts.push(text.slice(last))
  return parts
}

function formatAttachedFocus(sessions: FocusSession[]): { short: string; title: string } {
  const totalMin = sessions.reduce((acc, s) => acc + Math.max(1, Math.round(s.durationSec / 60)), 0)
  const ranges = sessions.map((s) => {
    const r = sessionTimeRange(s)
    return `${r.startHHMM}–${r.endHHMM}`
  })
  const short = sessions.length === 1 ? `⏱ ${totalMin}m` : `⏱ ${sessions.length}× ${totalMin}m`
  const title = `Foco registrado: ${ranges.join(', ')} · Total ${formatMinutes(totalMin * 60)}`
  return { short, title }
}

function addMonthsISO(iso: string, months: number): string {
  const d = parseISODate(iso)
  const targetDay = d.getDate()
  const next = new Date(d.getFullYear(), d.getMonth() + months, 1)
  const maxDay = new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate()
  next.setDate(Math.min(targetDay, maxDay))
  return toISODate(next)
}

/**
 * Módulo 📅 Calendário:
 * - 3 visualizações: Mês, Semana (timeblocking com linha da hora atual) e Agenda
 * - Camadas ligáveis: Eventos (○), Tarefas (•), Foco (⏱) e Humor
 * - Arrastar e soltar para reagendar entre dias (sincroniza com Diário e Google Agenda)
 * - Painel lateral retrátil com edição completa (início/fim) e Metas do mês (BuJo Monthly Log)
 */
export default function CalendarWindow({ win, setConfig }: WindowProps) {
  const today = useToday()
  const selected = (win.config?.selectedDate as string) ?? today
  const view = ((win.config?.view as CalView) ?? 'month') as CalView
  const monthStyle = ((win.config?.monthStyle as 'tiles' | 'list') ?? 'tiles') as 'tiles' | 'list'
  const showDetail = win.config?.showDetail !== false
  const layers: CalLayers = {
    ...DEFAULT_LAYERS,
    ...((win.config?.layers as Partial<CalLayers> | undefined) ?? {}),
  }

  const selectedDate = parseISODate(selected)
  const [viewYear, setViewYear] = useState(() => selectedDate.getFullYear())
  const [viewMonth, setViewMonth] = useState(() => selectedDate.getMonth())
  const [showLayersMenu, setShowLayersMenu] = useState(false)
  const [detailTab, setDetailTab] = useState<'day' | 'month'>('day')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [selectedBulletId, setSelectedBulletId] = useState<string | null>(null)
  const [selectedFocusId, setSelectedFocusId] = useState<string | null>(null)
  const pendingScrollMinRef = useRef<number | null>(null)
  const savedDetailRatio = typeof win.config?.detailRatio === 'number' ? win.config.detailRatio : 0.3
  const [detailRatio, setDetailRatio] = useState<number>(savedDetailRatio)
  const [draggingSplit, setDraggingSplit] = useState(false)
  const calBodyRef = useRef<HTMLDivElement>(null)
  const calMainRef = useRef<HTMLDivElement>(null)
  const weekScrollRef = useRef<HTMLDivElement>(null)
  const [weekColCount, setWeekColCount] = useState(7)
  const [monthTileLayout, setMonthTileLayout] = useState({ size: 16, gap: 3, maxTiles: 12 })
  const [dragOverDate, setDragOverDate] = useState<string | null>(null)
  const [dragOverAllDay, setDragOverAllDay] = useState<string | null>(null)
  const [dragOverSlot, setDragOverSlot] = useState<string | null>(null)
  const [dragGhost, setDragGhost] = useState<{ label: string; x: number; y: number } | null>(null)
  const dragStateRef = useRef<{
    id: string
    label: string
    startX: number
    startY: number
    active: boolean
  } | null>(null)
  const moveBulletToDateRef = useRef<(id: string, toDate: string) => Promise<void>>(async () => {})
  const moveBulletToAllDayRef = useRef<(id: string, toDate: string) => Promise<void>>(async () => {})
  const moveBulletToSlotRef = useRef<(id: string, toDate: string, hour: number) => Promise<void>>(async () => {})
  const [nowMin, setNowMin] = useState(() => {
    const n = new Date()
    return n.getHours() * 60 + n.getMinutes()
  })

  const filter = useTopicFilter().topicId
  const { byId } = useTopics()
  const gcal = useGoogleStatus()

  // Modal flutuante de criação rápida (padrão Google Calendar)
  const [createOpen, setCreateOpen] = useState(false)
  const [newType, setNewType] = useState<BulletType>('event')
  const [newDate, setNewDate] = useState('')
  const [newText, setNewText] = useState('')
  const [newDesc, setNewDesc] = useState('')
  const [newTime, setNewTime] = useState('')
  const [newEndTime, setNewEndTime] = useState('')
  const [newRepeat, setNewRepeat] = useState<RepeatMode>('none')
  const [topicId, setTopicId] = useState<string>()
  const activeTopicId = topicId ?? filter
  const quickInputRef = useRef<HTMLInputElement>(null)

  // Metas do mês (BuJo Monthly Log)
  const [goalDraft, setGoalDraft] = useState('')
  const monthKey = `month:${viewYear}-${String(viewMonth + 1).padStart(2, '0')}`

  // Quando o usuário navega de data no Diário, o Calendário acompanha (vai e vem)
  useEffect(() => {
    return onSelectCalendarDate((iso) => {
      const d = parseISODate(iso)
      setViewYear(d.getFullYear())
      setViewMonth(d.getMonth())
      setConfig({ selectedDate: iso === today ? undefined : iso })
    })
  }, [setConfig, today])

  useEffect(() => {
    const t = window.setInterval(() => {
      const n = new Date()
      setNowMin(n.getHours() * 60 + n.getMinutes())
    }, 60_000)
    return () => window.clearInterval(t)
  }, [])

  // Mede a largura/altura de .cal-main para adaptar dias na Semana e nº exato de quadrados inteiros no Mês
  useEffect(() => {
    const el = calMainRef.current
    if (!el) return
    const update = () => {
      const avail = Math.max(0, el.clientWidth - 46)
      const count = Math.max(1, Math.min(7, Math.floor(avail / MIN_WEEK_DAY_W)))
      setWeekColCount((prev) => (prev === count ? prev : count))

      const cellW = Math.max(15, (el.clientWidth - 24) / 7 - 12)
      const cellH = Math.max(15, (el.clientHeight - 44) / 6 - 26)
      const size = Math.max(14, Math.min(26, Math.round(Math.min(cellW / 6.5, cellH / 3.2))))
      const gap = size >= 20 ? 4 : 3
      const step = size + gap
      const tileCols = Math.max(1, Math.floor((cellW + gap) / step))
      const tileRows = Math.max(1, Math.floor((cellH + gap) / step))
      const maxTiles = Math.max(2, tileCols * tileRows)
      setMonthTileLayout((prev) =>
        prev.size === size && prev.gap === gap && prev.maxTiles === maxTiles
          ? prev
          : { size, gap, maxTiles },
      )
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Ao abrir a visão Semana, rola automaticamente para o item clicado ou para perto da hora atual
  useEffect(() => {
    if (view !== 'week') return
    const el = weekScrollRef.current
    if (!el) return
    if (pendingScrollMinRef.current !== null) {
      const targetTop = Math.max(0, (pendingScrollMinRef.current / 60) * HOUR_H - el.clientHeight / 3)
      pendingScrollMinRef.current = null
      el.scrollTo({ top: targetTop, behavior: 'smooth' })
      return
    }
    const targetHour = Math.max(0, Math.min(18, Math.floor(nowMin / 60) - 2))
    el.scrollTop = targetHour * HOUR_H
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view])

  function jumpToCalendarTime(startMin: number | null, opts: { bulletId?: string | null; focusId?: string | null }) {
    if (opts.bulletId !== undefined) setSelectedBulletId(opts.bulletId)
    if (opts.focusId !== undefined) setSelectedFocusId(opts.focusId)
    if (startMin === null) return
    if (view !== 'week') {
      pendingScrollMinRef.current = startMin
      setConfig({ view: 'week' })
      return
    }
    const el = weekScrollRef.current
    if (!el) return
    const targetTop = Math.max(0, (startMin / 60) * HOUR_H - el.clientHeight / 3)
    el.scrollTo({ top: targetTop, behavior: 'smooth' })
  }

  const cells = useMemo(() => monthCells(viewYear, viewMonth), [viewYear, viewMonth])
  const weekDays = useMemo(() => weekDaysOf(selected, weekColCount), [selected, weekColCount])

  const rangeStart = view === 'week' ? weekDays[0].iso : view === 'agenda' ? selected : cells[0].iso
  const rangeEnd =
    view === 'week'
      ? weekDays[weekDays.length - 1].iso
      : view === 'agenda'
        ? addDays(selected, 30)
        : cells[cells.length - 1].iso

  const data = useLiveQuery(async () => {
    const [bullets, sessions, reflections, monthlyGoals] = await Promise.all([
      db.bullets.where('date').between(rangeStart, rangeEnd, true, true).toArray(),
      db.focusSessions.where('date').between(rangeStart, rangeEnd, true, true).toArray(),
      db.dailyReflections.where('id').between(rangeStart, rangeEnd, true, true).toArray(),
      db.bullets.where('date').equals(monthKey).toArray(),
    ])
    const filteredBullets = bullets.filter((b) => inTopic(b.topicId, filter))
    const filteredSessions = sessions.filter((s) => inTopic(s.topicId, filter))
    const filteredGoals = monthlyGoals
      .filter((b) => inTopic(b.topicId, filter))
      .sort((a, b) => a.createdAt - b.createdAt)

    const byDate = new Map<
      string,
      {
        events: Bullet[]
        tasks: Bullet[]
        openTasks: number
        doneTasks: number
        focusMin: number
        focusBlocks: FocusSession[]
        mood?: DailyMood
      }
    >()

    const ensure = (iso: string) => {
      let entry = byDate.get(iso)
      if (!entry) {
        entry = { events: [], tasks: [], openTasks: 0, doneTasks: 0, focusMin: 0, focusBlocks: [] }
        byDate.set(iso, entry)
      }
      return entry
    }

    for (const b of filteredBullets) {
      const entry = ensure(b.date)
      if (b.type === 'event') entry.events.push(b)
      else if (b.type === 'task') {
        entry.tasks.push(b)
        if (b.status === 'open') entry.openTasks++
        else if (b.status === 'done') entry.doneTasks++
      }
    }

    for (const s of filteredSessions) {
      const entry = ensure(s.date)
      entry.focusMin += Math.round(s.durationSec / 60)
      if (s.topicId) entry.focusBlocks.push(s)
    }

    for (const r of reflections) {
      if (r.mood) ensure(r.id).mood = r.mood
    }

    for (const entry of byDate.values()) {
      entry.events.sort((a, b) => (a.time ?? '').localeCompare(b.time ?? ''))
      entry.focusBlocks.sort((a, b) => a.startedAt - b.startedAt)
    }

    const dayBullets = filteredBullets
      .filter((b) => b.date === selected)
      .sort((a, b) => {
        const oa = a.type === 'event' ? `0 ${a.time ?? ''}` : `1 ${String(a.createdAt).padStart(15, '0')}`
        const ob = b.type === 'event' ? `0 ${b.time ?? ''}` : `1 ${String(b.createdAt).padStart(15, '0')}`
        return oa.localeCompare(ob)
      })

    // Vincula sessões de foco a tarefas/eventos do mesmo dia com o mesmo texto para não duplicar itens
    const focusByBulletId = new Map<string, FocusSession[]>()
    const standaloneFocusByDate = new Map<string, FocusSession[]>()
    for (const [iso, entry] of byDate.entries()) {
      const allDayBullets = [...entry.events, ...entry.tasks]
      const bulletByNorm = new Map<string, Bullet>()
      for (const b of allDayBullets) {
        const key = normLabel(b.text)
        if (key && !bulletByNorm.has(key)) bulletByNorm.set(key, b)
      }
      const standalone: FocusSession[] = []
      for (const s of entry.focusBlocks) {
        const key = normLabel(s.label)
        const match = key ? bulletByNorm.get(key) : undefined
        if (match) {
          const list = focusByBulletId.get(match.id) ?? []
          list.push(s)
          focusByBulletId.set(match.id, list)
        } else {
          standalone.push(s)
        }
      }
      standaloneFocusByDate.set(iso, standalone)
    }

    const dayFocusBlocks = standaloneFocusByDate.get(selected) ?? []

    // Lista agrupada por dia para visão Agenda
    const agendaDays: { iso: string; items: Bullet[]; focusBlocks: FocusSession[] }[] = []
    if (view === 'agenda') {
      const grouped = new Map<string, { items: Bullet[]; focusBlocks: FocusSession[] }>()
      const ensureAgenda = (iso: string) => {
        let g = grouped.get(iso)
        if (!g) {
          g = { items: [], focusBlocks: [] }
          grouped.set(iso, g)
        }
        return g
      }
      for (const b of filteredBullets) {
        if (b.type === 'event' && !layers.events) continue
        if (b.type === 'task' && !layers.tasks) continue
        ensureAgenda(b.date).items.push(b)
      }
      if (layers.focus) {
        for (const [iso, standalone] of standaloneFocusByDate.entries()) {
          for (const s of standalone) {
            ensureAgenda(iso).focusBlocks.push(s)
          }
        }
      }
      for (const [iso, g] of [...grouped.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        g.items.sort((a, b) => {
          const oa = a.type === 'event' ? `0 ${a.time ?? ''}` : `1 ${String(a.createdAt).padStart(15, '0')}`
          const ob = b.type === 'event' ? `0 ${b.time ?? ''}` : `1 ${String(b.createdAt).padStart(15, '0')}`
          return oa.localeCompare(ob)
        })
        g.focusBlocks.sort((a, b) => a.startedAt - b.startedAt)
        agendaDays.push({ iso, items: g.items, focusBlocks: g.focusBlocks })
      }
    }

    return { byDate, dayBullets, dayFocusBlocks, focusByBulletId, filteredGoals, agendaDays }
  }, [rangeStart, rangeEnd, monthKey, filter, selected, view, layers.events, layers.tasks, layers.focus])

  function shiftPeriod(delta: number) {
    if (view === 'week') {
      pickDay(addDays(selected, delta * weekColCount))
      return
    }
    if (view === 'agenda') {
      pickDay(addDays(selected, delta * 14))
      return
    }
    const d = new Date(viewYear, viewMonth + delta, 1)
    setViewYear(d.getFullYear())
    setViewMonth(d.getMonth())
  }

  function pickDay(iso: string) {
    const d = parseISODate(iso)
    setViewYear(d.getFullYear())
    setViewMonth(d.getMonth())
    setConfig({ selectedDate: iso === today ? undefined : iso })
    selectJournalDate(iso)
  }

  function startDetailResize(e: React.PointerEvent<HTMLDivElement>) {
    e.preventDefault()
    e.stopPropagation()
    const bodyEl = calBodyRef.current
    if (!bodyEl || bodyEl.clientWidth <= 0) return
    const totalW = bodyEl.clientWidth
    const startX = e.clientX
    const startW = Math.max(190, Math.min(totalW * 0.55, totalW * detailRatio))
    let latestRatio = detailRatio
    setDraggingSplit(true)

    const onMove = (ev: PointerEvent) => {
      const dx = startX - ev.clientX
      const nextW = Math.max(190, Math.min(totalW * 0.55, startW + dx))
      latestRatio = Math.max(0.18, Math.min(0.55, Number((nextW / totalW).toFixed(4))))
      setDetailRatio(latestRatio)
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      setDraggingSplit(false)
      setConfig({ detailRatio: latestRatio })
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
  }

  function focusQuickAdd(iso: string, presetTime?: string) {
    pickDay(iso)
    setNewDate(iso)
    setNewText('')
    setNewDesc('')
    setNewRepeat('none')
    if (presetTime) {
      setNewType('event')
      setNewTime(presetTime)
      const [h, m] = presetTime.split(':').map(Number)
      if (Number.isFinite(h)) {
        setNewEndTime(`${String(Math.min(23, h + 1)).padStart(2, '0')}:${String(m || 0).padStart(2, '0')}`)
      }
    } else {
      setNewTime('')
      setNewEndTime('')
    }
    setCreateOpen(true)
    window.setTimeout(() => quickInputRef.current?.focus(), 40)
  }

  function toggleLayer(key: keyof CalLayers) {
    setConfig({ layers: { ...layers, [key]: !layers[key] } })
  }

  /** Exclusivo do modo TESTE (DEV): alterna um pacote completo de dados de teste na semana atual. */
  async function toggleDevCalendarSeed() {
    if (!import.meta.env.DEV) return
    const PREFIX = 'dev-test-cal-'
    const [existingB, existingS, existingT] = await Promise.all([
      db.bullets.where('id').startsWith(PREFIX).toArray(),
      db.focusSessions.where('id').startsWith(PREFIX).toArray(),
      db.topics.where('id').startsWith(PREFIX).toArray(),
    ])
    if (existingB.length > 0 || existingS.length > 0 || existingT.length > 0) {
      await db.transaction('rw', [db.bullets, db.focusSessions, db.topics], async () => {
        await db.bullets.bulkDelete(existingB.map((x) => x.id))
        await db.focusSessions.bulkDelete(existingS.map((x) => x.id))
        await db.topics.bulkDelete(existingT.map((x) => x.id))
      })
      return
    }

    const d0 = selected
    const dPrev = addDays(d0, -1)
    const dNext = addDays(d0, 1)
    const dNext2 = addDays(d0, 2)
    const now = Date.now()

    const mkTs = (iso: string, hh: number, mm: number) => {
      const p = parseISODate(iso)
      return new Date(p.getFullYear(), p.getMonth(), p.getDate(), hh, mm, 0, 0).getTime()
    }

    const tEstudo = `${PREFIX}topic-estudo`
    const tDev = `${PREFIX}topic-dev`
    const tSaude = `${PREFIX}topic-saude`
    const tLazer = `${PREFIX}topic-lazer`

    await db.transaction('rw', [db.bullets, db.focusSessions, db.topics], async () => {
      await db.topics.bulkPut([
        { id: tEstudo, name: 'Estudo', color: '#6E81ED', createdAt: now },
        { id: tDev, name: 'Game Dev', color: '#F97316', createdAt: now + 1 },
        { id: tSaude, name: 'Saúde', color: '#22C55E', createdAt: now + 2 },
        { id: tLazer, name: 'Lazer', color: '#EC4899', createdAt: now + 3 },
      ])

      await db.bullets.bulkPut([
        // Dia inteiro
        { id: `${PREFIX}b-allday`, date: d0, type: 'event', status: 'open', text: 'Entrega Sprint (dia todo)', topicId: tDev, createdAt: now + 10 },
        // Madrugada (24h)
        { id: `${PREFIX}b-night`, date: d0, type: 'event', status: 'open', text: 'Build da madrugada', description: 'Deploy e testes finais', time: '01:30', endTime: '02:30', topicId: tDev, createdAt: now + 11 },
        // 15 min ultra-curto
        { id: `${PREFIX}b-15m`, date: d0, type: 'event', status: 'open', text: 'Daily rápida (15m)', description: 'Alinhamento de equipe', time: '09:00', endTime: '09:15', topicId: tDev, createdAt: now + 12 },
        // 30 min (metade da hora)
        { id: `${PREFIX}b-30m`, date: d0, type: 'event', status: 'open', text: 'Revisão de código (30m)', description: 'PR do calendário', time: '09:30', endTime: '10:00', topicId: tDev, createdAt: now + 13 },
        // 1h com 3 elementos (Título + Horário + Descrição)
        { id: `${PREFIX}b-1h`, date: d0, type: 'event', status: 'open', text: 'UFPB - Engenharia', description: 'Centro de Informática - Sala 204', time: '10:30', endTime: '11:30', topicId: tEstudo, createdAt: now + 14 },
        // Sobreposição dupla (evento 14:00-16:00 + foco 13:45-14:35)
        { id: `${PREFIX}b-ov1`, date: d0, type: 'event', status: 'open', text: 'CheckPoint Projeto', description: 'Apresentação de progresso com o time e revisão de metas', time: '14:00', endTime: '16:00', topicId: tEstudo, createdAt: now + 15 },
        // Sobreposição tripla (17:00-18:00)
        { id: `${PREFIX}b-ov3a`, date: d0, type: 'event', status: 'open', text: 'Treino Academia', description: 'Peito e tríceps', time: '17:00', endTime: '18:00', topicId: tSaude, createdAt: now + 16 },
        { id: `${PREFIX}b-ov3b`, date: d0, type: 'event', status: 'open', text: 'Call rápida', description: 'Discord', time: '17:15', endTime: '17:45', topicId: tDev, createdAt: now + 17 },
        // Noite
        { id: `${PREFIX}b-late`, date: d0, type: 'event', status: 'open', text: 'Leitura noturna', description: 'Capítulo 4', time: '22:30', endTime: '23:30', topicId: tLazer, createdAt: now + 18 },
        // Tarefas (1 unificada com foco + 1 aberta)
        { id: `${PREFIX}b-task1`, date: d0, type: 'task', status: 'open', signifier: 'priority', text: 'Refatorar grade semanal', topicId: tDev, createdAt: now + 19 },
        { id: `${PREFIX}b-task2`, date: d0, type: 'task', status: 'done', text: 'Testar auto-update', topicId: tDev, createdAt: now + 20 },
        // Dias vizinhos
        { id: `${PREFIX}b-prev`, date: dPrev, type: 'event', status: 'open', text: 'Psicólogo', description: 'Consulta online', time: '14:20', endTime: '15:20', topicId: tSaude, createdAt: now + 21 },
        { id: `${PREFIX}b-next`, date: dNext, type: 'event', status: 'open', text: 'Prova de Cálculo', description: 'Bloco B - Auditório', time: '10:00', endTime: '12:00', topicId: tEstudo, createdAt: now + 22 },
        { id: `${PREFIX}b-next2`, date: dNext2, type: 'event', status: 'open', text: 'Cinema com amigos', description: 'Shopping Mangabeira', time: '19:30', endTime: '21:30', topicId: tLazer, createdAt: now + 23 },
      ])

      await db.focusSessions.bulkPut([
        // 25 min avulso
        { id: `${PREFIX}s-25m`, date: d0, topicId: tLazer, label: 'Genshin Daily', startedAt: mkTs(d0, 8, 10), durationSec: 25 * 60, rating: 'ok', note: 'Missões rápidas da manhã' },
        // 50 min unificado com a tarefa 'Refatorar grade semanal'
        { id: `${PREFIX}s-50m-u`, date: d0, topicId: tDev, label: 'Refatorar grade semanal', startedAt: mkTs(d0, 12, 10), durationSec: 50 * 60, rating: 'focused', note: 'Ajustado cálculo de colunas e altura proporcional' },
        // 50 min sobrepondo CheckPoint (13:45-14:35)
        { id: `${PREFIX}s-50m-ov`, date: d0, topicId: tDev, label: 'Estruturando código', startedAt: mkTs(d0, 13, 45), durationSec: 50 * 60, rating: 'focused', note: 'Quase finalizando a parte visual' },
        // 40 min formando sobreposição tripla às 17:00
        { id: `${PREFIX}s-40m-ov3`, date: d0, topicId: tEstudo, label: 'Estudo dirigido', startedAt: mkTs(d0, 17, 0), durationSec: 40 * 60, rating: 'distracted', note: 'Muitas interrupções no meio' },
      ])
    })
  }

  async function addQuick(e: React.FormEvent) {
    e.preventDefault()
    if (!newText.trim()) return
    const timePatch =
      newType === 'event' && newTime
        ? { time: newTime, endTime: newEndTime && newEndTime > newTime ? newEndTime : undefined }
        : {}

    const targetDate = newDate || selected
    const dates: string[] = [targetDate]
    if (newType === 'event' && newRepeat === 'weekly') {
      for (let i = 1; i < 8; i++) dates.push(addDays(targetDate, i * 7))
    } else if (newType === 'event' && newRepeat === 'monthly') {
      for (let i = 1; i < 6; i++) dates.push(addMonthsISO(targetDate, i))
    }

    const baseCreated = Date.now()
    await db.transaction('rw', db.bullets, async () => {
      for (let i = 0; i < dates.length; i++) {
        await db.bullets.add({
          id: uid(),
          date: dates[i],
          type: newType,
          status: 'open',
          text: newText.trim(),
          description: newType === 'event' && newDesc.trim() ? newDesc.trim() : undefined,
          topicId: activeTopicId || undefined,
          createdAt: baseCreated + i,
          ...timePatch,
        })
      }
    })
    setNewText('')
    setNewDesc('')
    setNewTime('')
    setNewEndTime('')
    setNewRepeat('none')
    setCreateOpen(false)
    if (targetDate !== selected) pickDay(targetDate)
  }

  async function addMonthlyGoal(e: React.FormEvent) {
    e.preventDefault()
    if (!goalDraft.trim()) return
    await db.bullets.add({
      id: uid(),
      date: monthKey,
      type: 'task',
      status: 'open',
      text: goalDraft.trim(),
      topicId: activeTopicId || undefined,
      createdAt: Date.now(),
    })
    setGoalDraft('')
  }

  async function moveBulletToDate(bulletId: string, toDate: string) {
    const b = await db.bullets.get(bulletId)
    if (!b || b.date === toDate) return
    await db.bullets.update(bulletId, { date: toDate })
    pickDay(toDate)
  }

  /** Move um item com horário para a faixa "Dia" (remove hora de início e fim). */
  async function moveBulletToAllDay(bulletId: string, toDate: string) {
    const b = await db.bullets.get(bulletId)
    if (!b) return
    await db.bullets.update(bulletId, { date: toDate, time: undefined, endTime: undefined })
    pickDay(toDate)
  }

  /** Move um item arrastado diretamente para um dia + hora na visão Semana (preservando duração). */
  async function moveBulletToSlot(bulletId: string, toDate: string, hour: number) {
    const b = await db.bullets.get(bulletId)
    if (!b) return
    const nextStartMin = hour * 60
    const nextTime = minutesToHHMM(nextStartMin)
    let nextEndTime: string | undefined
    const oldStart = timeToMinutes(b.time)
    const oldEnd = timeToMinutes(b.endTime)
    if (oldStart !== null && oldEnd !== null && oldEnd > oldStart) {
      nextEndTime = minutesToHHMM(nextStartMin + (oldEnd - oldStart))
    }
    await db.bullets.update(bulletId, {
      date: toDate,
      type: 'event',
      time: nextTime,
      endTime: nextEndTime,
    })
    pickDay(toDate)
  }

  function beginPointerDrag(e: React.PointerEvent, bullet: Bullet) {
    if (e.button !== 0) return
    const target = e.target as HTMLElement | null
    if (target?.closest('button, input, select')) return
    dragStateRef.current = {
      id: bullet.id,
      label: bullet.text,
      startX: e.clientX,
      startY: e.clientY,
      active: false,
    }
  }

  useEffect(() => {
    moveBulletToDateRef.current = moveBulletToDate
    moveBulletToAllDayRef.current = moveBulletToAllDay
    moveBulletToSlotRef.current = moveBulletToSlot
  })

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const ds = dragStateRef.current
      if (!ds) return
      if (!ds.active) {
        if (Math.hypot(e.clientX - ds.startX, e.clientY - ds.startY) < 6) return
        ds.active = true
      }
      e.preventDefault()
      setDragGhost({ label: ds.label, x: e.clientX, y: e.clientY })
      const hit = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null
      const slotEl = hit?.closest<HTMLElement>('[data-drop-slot]')
      if (slotEl) {
        setDragOverSlot(slotEl.dataset.dropSlot ?? null)
        setDragOverAllDay(null)
        setDragOverDate(null)
        return
      }
      const allDayEl = hit?.closest<HTMLElement>('[data-drop-allday]')
      if (allDayEl) {
        setDragOverAllDay(allDayEl.dataset.dropAllday ?? null)
        setDragOverSlot(null)
        setDragOverDate(null)
        return
      }
      const dateEl = hit?.closest<HTMLElement>('[data-drop-date]')
      setDragOverSlot(null)
      setDragOverAllDay(null)
      setDragOverDate(dateEl?.dataset.dropDate ?? null)
    }

    const onUp = (e: PointerEvent) => {
      const ds = dragStateRef.current
      if (!ds) return
      dragStateRef.current = null
      setDragGhost(null)
      setDragOverDate(null)
      setDragOverAllDay(null)
      setDragOverSlot(null)
      if (!ds.active) return

      const hit = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null
      const slotEl = hit?.closest<HTMLElement>('[data-drop-slot]')
      if (slotEl?.dataset.dropDate && slotEl.dataset.dropHour) {
        void moveBulletToSlotRef.current(ds.id, slotEl.dataset.dropDate, Number(slotEl.dataset.dropHour))
        return
      }
      const allDayEl = hit?.closest<HTMLElement>('[data-drop-allday]')
      if (allDayEl?.dataset.dropAllday) {
        void moveBulletToAllDayRef.current(ds.id, allDayEl.dataset.dropAllday)
        return
      }
      const dateEl = hit?.closest<HTMLElement>('[data-drop-date]')
      if (dateEl?.dataset.dropDate) {
        void moveBulletToDateRef.current(ds.id, dateEl.dataset.dropDate)
      }
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
  }, [])

  const monthLabel = monthFmt.format(new Date(viewYear, viewMonth, 1))
  const headerTitle =
    view === 'week'
      ? weekDays.length === 1
        ? `${WEEKDAYS[weekDays[0].dow]}, ${weekDays[0].day}/${weekDays[0].iso.slice(5, 7)}`
        : `${weekDays[0].day}/${weekDays[0].iso.slice(5, 7)} – ${weekDays[weekDays.length - 1].day}/${weekDays[weekDays.length - 1].iso.slice(5, 7)}`
      : view === 'agenda'
        ? `Próximos 30 dias`
        : monthLabel

  const selectedInfo = data?.byDate.get(selected)

  return (
    <div className="cal-win">
      {/* Cabeçalho compacto com navegação, abas Mês/Semana/Agenda, Camadas e painel lateral */}
      <div className="cal-topbar">
        <div className="cal-nav">
          <button type="button" className="yt-mini-icon" onClick={() => shiftPeriod(-1)} title="Anterior">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="15 18 9 12 15 6" />
            </svg>
          </button>
          <strong className="cap cal-title">{headerTitle}</strong>
          {(selected !== today || viewMonth !== parseISODate(today).getMonth()) && (
            <button type="button" className="chip yt-cat-pill" onClick={() => pickDay(today)} title="Voltar para hoje">
              Hoje
            </button>
          )}
          <button type="button" className="yt-mini-icon" onClick={() => shiftPeriod(1)} title="Próximo">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="9 18 15 12 9 6" />
            </svg>
          </button>
        </div>

        <div className="cal-actions">
          <div className="focus-tabs" role="tablist">
            {(
              [
                { id: 'month', label: 'Mês' },
                { id: 'week', label: 'Semana' },
                { id: 'agenda', label: 'Agenda' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={view === t.id}
                className={`focus-tab ${view === t.id ? 'active' : ''}`}
                onClick={() => setConfig({ view: t.id })}
              >
                {t.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            className="yt-mini-icon active"
            onClick={() => focusQuickAdd(selected)}
            title="Criar evento, tarefa ou nota (ou clique num horário vazio)"
          >
            ＋
          </button>

          {import.meta.env.DEV && (
            <button
              type="button"
              className="yt-mini-icon"
              onClick={() => void toggleDevCalendarSeed()}
              title="DEV: Popular ou limpar dados de teste nesta semana (15m, 30m, 1h, sobreposições, madrugada, focos)"
            >
              🧪
            </button>
          )}

          <button
            type="button"
            className={`yt-mini-icon cal-sync-btn ${gcal.syncing ? 'spinning active' : ''} ${gcal.error ? 'err' : ''}`}
            disabled={!gcal.connected || gcal.syncing}
            onClick={() => void syncGoogleNow()}
            title={
              !gcal.connected
                ? 'Google Agenda desconectado (conecte em ⋯ → Conta Google)'
                : gcal.syncing
                  ? 'Sincronizando com o Google Agenda…'
                  : gcal.error
                    ? `Erro ao sincronizar Google Agenda: ${gcal.error} (clique para tentar novamente)`
                    : gcal.lastSync
                      ? `Sincronizar Google Agenda agora (última: ${new Date(gcal.lastSync).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })})`
                      : 'Sincronizar Google Agenda agora'
            }
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polyline points="23 4 23 10 17 10" />
              <polyline points="1 20 1 14 7 14" />
              <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
            </svg>
          </button>

          <button
            type="button"
            className={`yt-mini-icon ${showLayersMenu ? 'active' : ''}`}
            onClick={() => setShowLayersMenu((v) => !v)}
            title="Camadas visíveis (Eventos, Tarefas, Foco, Humor)"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
              <polygon points="12 2 2 7 12 12 22 7 12 2" />
              <polyline points="2 17 12 22 22 17" />
              <polyline points="2 12 12 17 22 12" />
            </svg>
          </button>

          <button
            type="button"
            className={`yt-mini-icon ${showDetail ? 'active' : ''}`}
            onClick={() => setConfig({ showDetail: !showDetail })}
            title={showDetail ? 'Recolher painel de detalhes' : 'Abrir painel de detalhes e Metas do mês'}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="3" width="18" height="18" rx="2" />
              <line x1="15" y1="3" x2="15" y2="21" />
            </svg>
          </button>
        </div>
      </div>

      {/* Popover de camadas */}
      {showLayersMenu && (
        <div className="cal-layers-bar">
          <span className="small muted">Camadas:</span>
          {(
            [
              { key: 'events', label: '○ Eventos' },
              { key: 'tasks', label: '• Tarefas' },
              { key: 'focus', label: '⏱ Foco' },
              { key: 'mood', label: '😄 Humor' },
            ] as const
          ).map((l) => (
            <button
              key={l.key}
              type="button"
              className={`chip yt-cat-pill ${layers[l.key] ? 'active' : ''}`}
              onClick={() => toggleLayer(l.key)}
            >
              {l.label}
            </button>
          ))}
          {view === 'month' && (
            <button
              type="button"
              className="chip yt-cat-pill active"
              onClick={() => setConfig({ monthStyle: monthStyle === 'tiles' ? 'list' : 'tiles' })}
              title="Alternar estilo da visão Mês entre quadrados coloridos e lista"
            >
              {monthStyle === 'tiles' ? '⊞ Blocos' : '☰ Lista'}
            </button>
          )}
          <button
            type="button"
            className="yt-mini-icon"
            style={{ marginLeft: 'auto' }}
            onClick={() => setShowLayersMenu(false)}
            title="Fechar"
          >
            <IconClose size={13} />
          </button>
        </div>
      )}

      {/* Área principal adaptativa (grade à esquerda + divisor arrastável + painel lateral à direita) */}
      <div
        ref={calBodyRef}
        className={`cal-body ${showDetail ? 'with-detail' : ''}`}
        style={{ '--cal-detail-pct': `${(detailRatio * 100).toFixed(2)}%` } as React.CSSProperties}
      >
        <div ref={calMainRef} className="cal-main">
          {/* VISÃO MÊS */}
          {view === 'month' && (
            <div
              className="cal-grid"
              style={
                {
                  '--cal-tile-size': `${monthTileLayout.size}px`,
                  '--cal-tile-gap': `${monthTileLayout.gap}px`,
                } as React.CSSProperties
              }
            >
              {WEEKDAYS.map((w) => (
                <div key={w} className="cal-head">
                  {w}
                </div>
              ))}
              {cells.map((c) => {
                const info = data?.byDate.get(c.iso)
                const isToday = c.iso === today
                const isSelected = c.iso === selected
                const isDragOver = dragOverDate === c.iso
                return (
                  <div
                    key={c.iso}
                    role="button"
                    tabIndex={0}
                    data-drop-date={c.iso}
                    className={`cal-day ${c.inMonth ? '' : 'out'} ${isToday ? 'today' : ''} ${isSelected ? 'selected' : ''} ${isDragOver ? 'drag-over' : ''}`}
                    onClick={() => pickDay(c.iso)}
                    onDoubleClick={() => focusQuickAdd(c.iso)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        pickDay(c.iso)
                      }
                    }}
                    title="Clique para selecionar · Duplo clique para adicionar · Arraste itens para reagendar"
                  >
                    <div className="cal-day-top">
                      <span className="cal-num">{c.day}</span>
                      <span className="cal-badges">
                        {layers.mood && info?.mood && (
                          <span className="cal-mood" title="Humor do dia">
                            {MOOD_EMOJI[info.mood]}
                          </span>
                        )}
                        {layers.focus && info && info.focusMin > 0 && (
                          <span className="cal-focus-badge" title={`${info.focusMin} min focado`}>
                            {info.focusMin}m
                          </span>
                        )}
                        {layers.tasks && info && (info.openTasks > 0 || info.doneTasks > 0) && (
                          <span className="cal-tasks" title={`${info.openTasks} aberta(s), ${info.doneTasks} concluída(s)`}>
                            {info.openTasks > 0 ? `•${info.openTasks}` : `✓${info.doneTasks}`}
                          </span>
                        )}
                      </span>
                    </div>

                    {monthStyle === 'tiles' ? (
                      (() => {
                        type TileItem = {
                          key: string
                          kind: 'event' | 'focus' | 'task'
                          color: string
                          done?: boolean
                          priority?: boolean
                          title: string
                          onClick: () => void
                        }
                        const tiles: TileItem[] = []
                        if (layers.events) {
                          for (const ev of info?.events ?? []) {
                            const topic = ev.topicId ? byId.get(ev.topicId) : undefined
                            tiles.push({
                              key: `te-${ev.id}`,
                              kind: 'event',
                              color: topic?.color ?? 'var(--accent)',
                              title: `○ ${ev.time ? `${timeLabel(ev)} · ` : ''}${ev.text}${topic ? ` (${topic.name})` : ''}`,
                              onClick: () => {
                                pickDay(c.iso)
                                setSelectedBulletId(ev.id)
                                setSelectedFocusId(null)
                              },
                            })
                          }
                        }
                        if (layers.focus) {
                          const eventNames = new Set(
                            layers.events ? (info?.events ?? []).map((ev) => normLabel(ev.text)).filter(Boolean) : [],
                          )
                          for (const s of info?.focusBlocks ?? []) {
                            if (!s.topicId || !byId.has(s.topicId) || eventNames.has(normLabel(s.label))) continue
                            const topic = byId.get(s.topicId)!
                            const { startHHMM, endHHMM } = sessionTimeRange(s)
                            const mins = Math.max(1, Math.round(s.durationSec / 60))
                            const label = s.label.trim() || topic.name
                            tiles.push({
                              key: `tf-${s.id}`,
                              kind: 'focus',
                              color: topic.color,
                              title: `⏱ ${startHHMM}–${endHHMM} (${mins}m) · ${label} (${topic.name})`,
                              onClick: () => {
                                pickDay(c.iso)
                                setSelectedFocusId(s.id)
                                setSelectedBulletId(null)
                              },
                            })
                          }
                        }
                        if (layers.tasks) {
                          for (const tk of info?.tasks ?? []) {
                            const topic = tk.topicId ? byId.get(tk.topicId) : undefined
                            tiles.push({
                              key: `tt-${tk.id}`,
                              kind: 'task',
                              color: topic?.color ?? '#94a3b8',
                              done: tk.status === 'done',
                              priority: tk.signifier === 'priority',
                              title: `${tk.status === 'done' ? '×' : '•'} ${tk.text}${topic ? ` (${topic.name})` : ''}`,
                              onClick: () => {
                                pickDay(c.iso)
                                setSelectedBulletId(tk.id)
                                setSelectedFocusId(null)
                              },
                            })
                          }
                        }
                        const overflow = tiles.length > monthTileLayout.maxTiles ? tiles.length - (monthTileLayout.maxTiles - 1) : 0
                        const shown = overflow > 0 ? tiles.slice(0, monthTileLayout.maxTiles - 1) : tiles
                        return (
                          <div className="cal-tiles">
                            {shown.map((t) => (
                              <span
                                key={t.key}
                                className={`cal-tile is-${t.kind} ${t.done ? 'is-done' : ''}`}
                                style={
                                  t.kind === 'focus'
                                    ? {
                                        background: `color-mix(in srgb, ${t.color} 32%, transparent)`,
                                        borderColor: t.color,
                                      }
                                    : t.kind === 'event'
                                      ? {
                                          background: `color-mix(in srgb, ${t.color} 76%, var(--surface-2))`,
                                          borderColor: t.color,
                                        }
                                      : {
                                          background: `color-mix(in srgb, ${t.color} 50%, var(--surface-2))`,
                                          borderColor: `color-mix(in srgb, ${t.color} 80%, transparent)`,
                                        }
                                }
                                onClick={(e) => {
                                  e.stopPropagation()
                                  t.onClick()
                                }}
                                title={t.title}
                              >
                                {t.kind === 'event' ? (
                                  <svg width="8" height="8" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                                    <circle cx="6" cy="6" r="3.8" />
                                  </svg>
                                ) : t.kind === 'focus' ? (
                                  <svg width="9" height="9" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
                                    <circle cx="7" cy="7.5" r="4.5" />
                                    <path d="M7 5.2v2.4l1.6 1" />
                                    <path d="M5.5 1.5h3" />
                                  </svg>
                                ) : t.done ? (
                                  <svg width="9" height="9" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                    <polyline points="2.2 6.4 4.8 9 9.8 3.2" />
                                  </svg>
                                ) : t.priority ? (
                                  <svg width="9" height="9" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
                                    <path d="M6 1.2l1.4 3 3.3.4-2.4 2.2.6 3.2L6 8.4 3.1 10l.6-3.2L1.3 4.6l3.3-.4z" />
                                  </svg>
                                ) : (
                                  <svg width="6" height="6" viewBox="0 0 8 8" fill="currentColor" aria-hidden="true">
                                    <circle cx="4" cy="4" r="2.6" />
                                  </svg>
                                )}
                              </span>
                            ))}
                            {overflow > 0 && (
                              <span
                                className="cal-tile is-more"
                                title={`+${overflow} item(ns) neste dia (clique para ver todos)`}
                              >
                                +{overflow}
                              </span>
                            )}
                          </div>
                        )
                      })()
                    ) : (
                      (layers.events || layers.focus) && (
                        <div className="cal-events">
                          {layers.events &&
                            info?.events.slice(0, 2).map((ev) => {
                              const topic = ev.topicId ? byId.get(ev.topicId) : undefined
                              return (
                                <div
                                  key={ev.id}
                                  onPointerDown={(e) => beginPointerDrag(e, ev)}
                                  className="cal-ev"
                                  style={topic ? { borderLeftColor: topic.color } : undefined}
                                  title={`${ev.time ? ev.time + ' ' : ''}${ev.text} (arraste para outro dia)`}
                                >
                                  {ev.time && <span className="cal-ev-time">{ev.time}</span>}
                                  <span>{ev.text}</span>
                                </div>
                              )
                            })}
                          {layers.focus &&
                            (() => {
                              const shownEv = layers.events ? Math.min(2, info?.events.length ?? 0) : 0
                              const maxFocus = Math.max(1, 3 - shownEv)
                              const eventNames = new Set(
                                layers.events ? (info?.events ?? []).map((ev) => normLabel(ev.text)).filter(Boolean) : [],
                              )
                              const blocks = (info?.focusBlocks ?? []).filter(
                                (s) => s.topicId && byId.has(s.topicId) && !eventNames.has(normLabel(s.label)),
                              )
                              const overflowEv = layers.events ? Math.max(0, (info?.events.length ?? 0) - 2) : 0
                              const overflowFocus = Math.max(0, blocks.length - maxFocus)
                              const totalOverflow = overflowEv + overflowFocus
                              return (
                                <>
                                  {blocks.slice(0, maxFocus).map((s) => {
                                    const topic = byId.get(s.topicId!)!
                                    const { startHHMM, endHHMM } = sessionTimeRange(s)
                                    const mins = Math.max(1, Math.round(s.durationSec / 60))
                                    const label = s.label.trim() || topic.name
                                    return (
                                      <div
                                        key={`f-${s.id}`}
                                        className="cal-ev cal-ev-focus"
                                        style={{
                                          borderLeftColor: topic.color,
                                          background: `color-mix(in srgb, ${topic.color} 16%, transparent)`,
                                        }}
                                        title={`⏱ ${startHHMM}–${endHHMM} (${mins} min) · ${topic.name}${s.label.trim() ? ` — ${s.label.trim()}` : ''}`}
                                      >
                                        <span className="cal-ev-time">⏱ {startHHMM}</span>
                                        <span>{label}</span>
                                      </div>
                                    )
                                  })}
                                  {totalOverflow > 0 && <div className="cal-more">+{totalOverflow} mais</div>}
                                </>
                              )
                            })()}
                          {!layers.focus && layers.events && info && info.events.length > 2 && (
                            <div className="cal-more">+{info.events.length - 2} mais</div>
                          )}
                        </div>
                      )
                    )}
                  </div>
                )
              })}
            </div>
          )}

          {/* VISÃO SEMANA (TIMEBLOCKING) */}
          {view === 'week' && (
            <div className="cal-week" style={{ '--cal-week-cols': weekDays.length } as React.CSSProperties}>
              <div className="cal-week-head">
                <div className="cal-week-gutter" />
                {weekDays.map((d) => {
                  const isToday = d.iso === today
                  const isSelected = d.iso === selected
                  const info = data?.byDate.get(d.iso)
                  return (
                    <button
                      key={d.iso}
                      type="button"
                      data-drop-date={d.iso}
                      className={`cal-week-colhead ${isToday ? 'today' : ''} ${isSelected ? 'selected' : ''} ${dragOverDate === d.iso ? 'drag-over' : ''}`}
                      onClick={() => pickDay(d.iso)}
                    >
                      <span className="muted" style={{ fontSize: 10 }}>
                        {WEEKDAYS[d.dow]}
                      </span>
                      <strong style={{ fontSize: 13 }}>{d.day}</strong>
                      {layers.tasks && info && info.openTasks > 0 && (
                        <span className="cal-tasks">•{info.openTasks}</span>
                      )}
                    </button>
                  )
                })}
              </div>

              {/* Faixa de eventos de dia inteiro */}
              <div className="cal-week-allday">
                <div className="cal-week-gutter small muted">Dia</div>
                {weekDays.map((d) => {
                  const info = data?.byDate.get(d.iso)
                  const allDay = layers.events ? (info?.events.filter((e) => !e.time) ?? []) : []
                  return (
                    <div
                      key={d.iso}
                      data-drop-allday={d.iso}
                      className={`cal-week-allday-cell ${dragOverAllDay === d.iso ? 'drag-over' : ''}`}
                      title="Solte aqui para deixar como item do dia (sem horário fixo)"
                    >
                      {allDay.map((ev) => {
                        const topic = ev.topicId ? byId.get(ev.topicId) : undefined
                        return (
                          <div
                            key={ev.id}
                            onPointerDown={(e) => beginPointerDrag(e, ev)}
                            className="cal-ev"
                            style={topic ? { borderLeftColor: topic.color } : undefined}
                            onClick={() => {
                              pickDay(d.iso)
                              setEditingId(ev.id)
                            }}
                            title={ev.text}
                          >
                            <span>{ev.text}</span>
                          </div>
                        )
                      })}
                    </div>
                  )
                })}
              </div>

              {/* Grade de horas 00:00 → 23:00 */}
              <div ref={weekScrollRef} className="cal-week-scroll">
                <div className="cal-week-grid" style={{ height: HOURS.length * HOUR_H }}>
                  <div className="cal-week-hours">
                    {HOURS.map((h) => (
                      <div key={h} className="cal-week-hour-lbl" style={{ height: HOUR_H }}>
                        {String(h).padStart(2, '0')}:00
                      </div>
                    ))}
                  </div>
                  {weekDays.map((d) => {
                    const info = data?.byDate.get(d.iso)
                    const timed = layers.events ? (info?.events.filter((e) => e.time) ?? []) : []
                    const weekItems: WeekBlockItem[] = []
                    for (const ev of timed) {
                      const startMin = timeToMinutes(ev.time) ?? 9 * 60
                      const endMin = timeToMinutes(ev.endTime) ?? startMin + 60
                      weekItems.push({ kind: 'event', id: ev.id, startMin, endMin, ev })
                    }
                    if (layers.focus) {
                      for (const s of info?.focusBlocks ?? []) {
                        const topic = s.topicId ? byId.get(s.topicId) : undefined
                        if (!topic) continue
                        const { startMin, endMin } = sessionTimeRange(s)
                        weekItems.push({ kind: 'focus', id: `f-${s.id}`, startMin, endMin, session: s, topic })
                      }
                    }
                    const positioned = layoutDayBlocks(weekItems)
                    const isToday = d.iso === today
                    const nowTop = (nowMin / 60) * HOUR_H
                    return (
                      <div
                        key={d.iso}
                        className={`cal-week-daycol ${isToday ? 'today' : ''}`}
                      >
                        {HOURS.map((h) => {
                          const slotKey = `${d.iso}-${h}`
                          return (
                            <div
                              key={h}
                              data-drop-slot={slotKey}
                              data-drop-date={d.iso}
                              data-drop-hour={String(h)}
                              className={`cal-week-slot ${dragOverSlot === slotKey ? 'drag-over' : ''}`}
                              style={{ height: HOUR_H }}
                              onClick={() => focusQuickAdd(d.iso, `${String(h).padStart(2, '0')}:00`)}
                              title={`Clique para criar ou solte um item às ${String(h).padStart(2, '0')}:00`}
                            />
                          )
                        })}
                        {isToday && nowTop >= 0 && nowTop <= HOURS.length * HOUR_H && (
                          <div className="cal-now-line" style={{ top: nowTop }} />
                        )}
                        {positioned.map(({ item, col, cols }) => {
                          const top = Math.max(0, (item.startMin / 60) * HOUR_H)
                          const leftPct = (col / cols) * 100
                          const widthPct = (1 / cols) * 100
                          const horizontalStyle = {
                            left: `calc(${leftPct}% + 2px)`,
                            width: `calc(${widthPct}% - 4px)`,
                          }
                          if (item.kind === 'event') {
                            const ev = item.ev
                            const durMin = Math.max(1, item.endMin - item.startMin)
                            const height = Math.max(20, (durMin / 60) * HOUR_H)
                            const topic = ev.topicId ? byId.get(ev.topicId) : undefined
                            const rangeText = ev.time ? (ev.endTime ? `${ev.time} – ${ev.endTime}` : ev.time) : ''
                            return (
                              <div
                                key={ev.id}
                                onPointerDown={(e) => beginPointerDrag(e, ev)}
                                className={`cal-week-block ${height < 30 ? 'compact' : ''} ${editingId === ev.id || selectedBulletId === ev.id ? 'is-selected' : ''}`}
                                style={{
                                  top,
                                  height,
                                  ...horizontalStyle,
                                  borderLeftColor: topic?.color ?? 'var(--accent)',
                                  background: topic
                                    ? `color-mix(in srgb, ${topic.color} 22%, var(--surface-2))`
                                    : undefined,
                                }}
                                onClick={(e) => {
                                  e.stopPropagation()
                                  setSelectedFocusId(null)
                                  setSelectedBulletId(ev.id)
                                  pickDay(d.iso)
                                  if (!showDetail) setConfig({ showDetail: true })
                                  setDetailTab('day')
                                  setEditingId(ev.id)
                                }}
                                title={`${ev.text}${rangeText ? `\n${rangeText}` : ''}${ev.description ? `\n${ev.description}` : ''}`}
                              >
                                <span className="cal-block-title">{ev.text}</span>
                                {height >= 30 && rangeText && <span className="cal-block-time">{rangeText}</span>}
                                {height >= 48 && ev.description && (
                                  <span
                                    className="cal-block-desc"
                                    style={{ WebkitLineClamp: height >= 72 ? 2 : 1 }}
                                  >
                                    {ev.description}
                                  </span>
                                )}
                              </div>
                            )
                          }
                          const s = item.session
                          const topic = item.topic
                          const { startHHMM, endHHMM } = sessionTimeRange(s)
                          const durMin = Math.max(1, item.endMin - item.startMin)
                          const height = Math.max(20, (durMin / 60) * HOUR_H)
                          const mins = Math.max(1, Math.round(s.durationSec / 60))
                          const label = s.label.trim() || topic.name
                          const isSel = selectedFocusId === s.id
                          return (
                            <div
                              key={item.id}
                              role="button"
                              tabIndex={0}
                              className={`cal-week-block cal-week-focus ${height < 30 ? 'compact' : ''} ${isSel ? 'is-selected' : ''}`}
                              style={{
                                top,
                                height,
                                ...horizontalStyle,
                                borderLeftColor: topic.color,
                                background: `color-mix(in srgb, ${topic.color} 26%, var(--surface-2))`,
                              }}
                              onClick={(e) => {
                                e.stopPropagation()
                                setEditingId(null)
                                setSelectedFocusId((cur) => (cur === s.id ? null : s.id))
                                pickDay(d.iso)
                                if (!showDetail) setConfig({ showDetail: true })
                                setDetailTab('day')
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault()
                                  setSelectedFocusId((cur) => (cur === s.id ? null : s.id))
                                  pickDay(d.iso)
                                }
                              }}
                              title={`${label}\n${startHHMM} – ${endHHMM} (${mins} min) · ${topic.name}${s.note ? `\n${s.note}` : ''}`}
                            >
                              <span className="cal-block-title">{label}</span>
                              {height >= 30 && (
                                <span className="cal-block-time">
                                  {startHHMM} – {endHHMM}
                                </span>
                              )}
                              {height >= 48 && s.note && (
                                <span
                                  className="cal-block-desc"
                                  style={{ WebkitLineClamp: height >= 72 ? 2 : 1 }}
                                >
                                  {s.note}
                                </span>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    )
                  })}
                </div>
              </div>
            </div>
          )}

          {/* VISÃO AGENDA */}
          {view === 'agenda' && (
            <div className="cal-agenda">
              {data?.agendaDays && data.agendaDays.length > 0 ? (
                data.agendaDays.map((group) => (
                  <div key={group.iso} className="cal-agenda-day">
                    <button
                      type="button"
                      className={`cal-agenda-head ${group.iso === today ? 'today' : ''} ${group.iso === selected ? 'selected' : ''}`}
                      onClick={() => pickDay(group.iso)}
                    >
                      <span className="cap">{dateLong(group.iso)}</span>
                      {group.iso === today && <span className="yt-next-badge">Hoje</span>}
                    </button>
                    <ul className="plain cal-day-list">
                      {group.items.map((b) => {
                        const attached = layers.focus ? data?.focusByBulletId.get(b.id) : undefined
                        const focusTopic = attached?.[0]?.topicId ? byId.get(attached[0].topicId) : undefined
                        const displayTopic = (b.topicId ? byId.get(b.topicId) : undefined) ?? focusTopic
                        const attachedInfo = attached && attached.length > 0 ? formatAttachedFocus(attached) : null
                        return (
                          <li
                            key={b.id}
                            className={`row tight ${b.status === 'done' ? 'done' : ''}`}
                            style={
                              attachedInfo && displayTopic
                                ? { borderLeft: `3px solid ${displayTopic.color}`, paddingLeft: 5 }
                                : undefined
                            }
                          >
                            <button
                              type="button"
                              className="sym"
                              disabled={b.type !== 'task'}
                              onClick={() => void db.bullets.update(b.id, { status: b.status === 'done' ? 'open' : 'done' })}
                            >
                              {b.type === 'event' ? '○' : b.type === 'note' ? '–' : b.status === 'done' ? '×' : '•'}
                            </button>
                            {b.type === 'event' && b.time && <span className="time">{timeLabel(b)}</span>}
                            <span className="text yt-title" style={{ flex: 1 }}>
                              {b.signifier === 'priority' ? '★ ' : ''}
                              {renderWikiText(b.text)}
                            </span>
                            {attachedInfo && (
                              <span
                                className="cal-attached-focus"
                                style={
                                  displayTopic
                                    ? {
                                        color: displayTopic.color,
                                        background: `color-mix(in srgb, ${displayTopic.color} 16%, transparent)`,
                                      }
                                    : undefined
                                }
                                title={attachedInfo.title}
                              >
                                {attachedInfo.short}
                              </span>
                            )}
                            {b.gcalId && (
                              <span className="gcal" title="Sincronizado com o Google Agenda">
                                G
                              </span>
                            )}
                            <TopicTag topic={displayTopic} />
                          </li>
                        )
                      })}
                      {group.focusBlocks.map((s) => {
                        const topic = s.topicId ? byId.get(s.topicId) : undefined
                        if (!topic) return null
                        const { startHHMM, endHHMM } = sessionTimeRange(s)
                        const mins = Math.max(1, Math.round(s.durationSec / 60))
                        const label = s.label.trim() || topic.name
                        return (
                          <li
                            key={`f-${s.id}`}
                            className="row tight cal-focus-row"
                            style={{ borderLeftColor: topic.color }}
                            title={`Sessão de foco: ${startHHMM}–${endHHMM} (${mins} min)`}
                          >
                            <span className="sym" aria-hidden="true">
                              ⏱
                            </span>
                            <span className="time">
                              {startHHMM}–{endHHMM}
                            </span>
                            <span className="text yt-title" style={{ flex: 1 }}>
                              {label}
                            </span>
                            <span className="cal-focus-badge">{mins}m</span>
                            <TopicTag topic={topic} />
                          </li>
                        )
                      })}
                    </ul>
                  </div>
                ))
              ) : (
                <p className="muted small journal-empty">Nenhum evento ou tarefa nos próximos 30 dias.</p>
              )}
            </div>
          )}
        </div>

        {/* Divisor arrastável + Painel lateral retrátil: Detalhes do Dia + Metas do Mês */}
        {showDetail && (
          <>
            <div
              className={`cal-splitter ${draggingSplit ? 'dragging' : ''}`}
              onPointerDown={startDetailResize}
              title="Arraste para redimensionar o painel lateral"
            />
            <aside className="cal-detail">
            <div className="row between" style={{ gap: 6 }}>
              <div className="focus-tabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={detailTab === 'day'}
                  className={`focus-tab ${detailTab === 'day' ? 'active' : ''}`}
                  onClick={() => setDetailTab('day')}
                >
                  Dia
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={detailTab === 'month'}
                  className={`focus-tab ${detailTab === 'month' ? 'active' : ''}`}
                  onClick={() => setDetailTab('month')}
                >
                  Metas do mês {data?.filteredGoals.length ? `(${data.filteredGoals.length})` : ''}
                </button>
              </div>
              {detailTab === 'day' && selectedInfo && (selectedInfo.focusMin > 0 || selectedInfo.mood) && (
                <span className="small muted row tight">
                  {selectedInfo.mood && <span>{MOOD_EMOJI[selectedInfo.mood]}</span>}
                  {selectedInfo.focusMin > 0 && <span>⏱ {formatMinutes(selectedInfo.focusMin * 60)}</span>}
                </span>
              )}
            </div>

            {detailTab === 'day' ? (
              <>
                <div className="row between">
                  <strong className="cap small">{dateLong(selected)}</strong>
                  <small className="muted">{data?.dayBullets.length ?? 0} item(ns)</small>
                </div>

                <ul className="plain cal-day-list">
                  {data?.dayBullets.map((b) => {
                    if (editingId === b.id) {
                      return (
                        <li key={b.id}>
                          <CalBulletEdit bullet={b} onDone={() => setEditingId(null)} />
                        </li>
                      )
                    }
                    const attached = layers.focus ? data.focusByBulletId.get(b.id) : undefined
                    const focusTopic = attached?.[0]?.topicId ? byId.get(attached[0].topicId) : undefined
                    const displayTopic = (b.topicId ? byId.get(b.topicId) : undefined) ?? focusTopic
                    const attachedInfo = attached && attached.length > 0 ? formatAttachedFocus(attached) : null
                    const jumpMin =
                      b.type === 'event' && b.time
                        ? timeToMinutes(b.time)
                        : attached?.[0]
                          ? sessionTimeRange(attached[0]).startMin
                          : null
                    const isBulletSelected =
                      selectedBulletId === b.id || (attached?.some((s) => s.id === selectedFocusId) ?? false)
                    return (
                      <li
                        key={b.id}
                        onPointerDown={(e) => beginPointerDrag(e, b)}
                        onClick={(e) => {
                          if ((e.target as HTMLElement).closest('button')) return
                          if (b.type === 'event' && b.time) {
                            jumpToCalendarTime(jumpMin, { bulletId: b.id, focusId: null })
                          } else if (attached?.[0]) {
                            jumpToCalendarTime(jumpMin, { bulletId: null, focusId: attached[0].id })
                          } else {
                            setSelectedBulletId(b.id)
                            setSelectedFocusId(null)
                          }
                        }}
                        className={`cal-detail-item ${b.status === 'done' ? 'done' : ''} ${isBulletSelected ? 'is-selected' : ''}`}
                        style={
                          attachedInfo && displayTopic
                            ? { borderLeft: `3px solid ${displayTopic.color}`, paddingLeft: 5 }
                            : undefined
                        }
                        title={
                          b.type === 'event' && b.time
                            ? `${timeLabel(b)} · Clique para ir até o bloco no calendário · Duplo clique para editar`
                            : 'Clique para destacar · Duplo clique para editar · Arraste para reagendar'
                        }
                      >
                        <button
                          type="button"
                          className="sym"
                          disabled={b.type !== 'task'}
                          onClick={() => void db.bullets.update(b.id, { status: b.status === 'done' ? 'open' : 'done' })}
                        >
                          {b.type === 'event' ? '○' : b.type === 'note' ? '–' : b.status === 'done' ? '×' : '•'}
                        </button>
                        <span className="text yt-title" style={{ flex: 1 }} onDoubleClick={() => setEditingId(b.id)}>
                          {b.signifier === 'priority' ? '★ ' : ''}
                          {renderWikiText(b.text)}
                        </span>
                        {attachedInfo && (
                          <span
                            className="cal-attached-focus"
                            style={
                              displayTopic
                                ? {
                                    color: displayTopic.color,
                                    background: `color-mix(in srgb, ${displayTopic.color} 16%, transparent)`,
                                  }
                                : undefined
                            }
                            title={attachedInfo.title}
                          >
                            {attachedInfo.short}
                          </span>
                        )}
                        {b.gcalId && (
                          <span className="gcal" title="Sincronizado com o Google Agenda">
                            G
                          </span>
                        )}
                        <TopicTag topic={displayTopic} />
                        <span className="cal-item-actions">
                          <button type="button" className="icon-btn ghost" title="Editar" onClick={() => setEditingId(b.id)}>
                            ✎
                          </button>
                          <button
                            type="button"
                            className="icon-btn ghost"
                            title="Excluir"
                            onClick={() => void db.bullets.delete(b.id)}
                          >
                            ✕
                          </button>
                        </span>
                      </li>
                    )
                  })}
                </ul>

                {layers.focus && data && data.dayFocusBlocks.length > 0 && (
                  <div className="cal-focus-sec">
                    <div className="row between">
                      <small className="muted">⏱ Blocos de foco ({data.dayFocusBlocks.length})</small>
                    </div>
                    <ul className="plain cal-day-list">
                      {data.dayFocusBlocks.map((s) => {
                        const topic = s.topicId ? byId.get(s.topicId) : undefined
                        if (!topic) return null
                        const { startMin, startHHMM, endHHMM } = sessionTimeRange(s)
                        const mins = Math.max(1, Math.round(s.durationSec / 60))
                        const label = s.label.trim() || topic.name
                        const isSel = selectedFocusId === s.id
                        return (
                          <li key={`f-${s.id}`} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                            <div
                              role="button"
                              tabIndex={0}
                              className={`cal-focus-row ${isSel ? 'is-selected' : ''}`}
                              style={{ borderLeftColor: topic.color }}
                              onClick={() => {
                                const nextId = selectedFocusId === s.id ? null : s.id
                                jumpToCalendarTime(nextId ? startMin : null, { bulletId: null, focusId: nextId })
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault()
                                  const nextId = selectedFocusId === s.id ? null : s.id
                                  jumpToCalendarTime(nextId ? startMin : null, { bulletId: null, focusId: nextId })
                                }
                              }}
                              title={`Sessão de foco: ${startHHMM}–${endHHMM} (${mins} min) · Clique para ir até o bloco`}
                            >
                              <span className="text yt-title" style={{ flex: 1 }}>
                                {label}
                              </span>
                              <span className="cal-focus-badge">{mins}m</span>
                              <TopicTag topic={topic} />
                            </div>
                            {isSel && (
                              <div className="cal-focus-note">
                                <span className="time" style={{ marginRight: 6 }}>
                                  ⏱ {startHHMM}–{endHHMM}
                                </span>
                                {s.rating && <strong style={{ marginRight: 6 }}>{FOCUS_RATING_LABEL[s.rating]}</strong>}
                                {s.note && <span>{s.note}</span>}
                              </div>
                            )}
                          </li>
                        )
                      })}
                    </ul>
                  </div>
                )}

                {(!data?.dayBullets || data.dayBullets.length === 0) &&
                  (!layers.focus || !data?.dayFocusBlocks || data.dayFocusBlocks.length === 0) && (
                    <p className="muted small" style={{ margin: '4px 0' }}>
                      Dia livre. Clique em <strong>＋</strong> ou num horário vazio para criar.
                    </p>
                  )}
              </>
            ) : (
              /* BuJo Monthly Log — Metas/Tarefas do mês sem data fixa */
              <>
                <p className="muted small" style={{ margin: 0 }}>
                  Tarefas de <strong className="cap">{monthLabel}</strong> ainda sem dia fixo. Clique em{' '}
                  <strong>→ Dia</strong> para encaixar em {selected.slice(8, 10)}/{selected.slice(5, 7)}.
                </p>

                <form className="row tight" onSubmit={addMonthlyGoal}>
                  <input
                    placeholder="Nova meta ou tarefa do mês…"
                    value={goalDraft}
                    onChange={(e) => setGoalDraft(e.target.value)}
                  />
                  <button type="submit" className="primary" disabled={!goalDraft.trim()}>
                    ＋
                  </button>
                </form>

                <ul className="plain cal-day-list">
                  {data?.filteredGoals.map((g) => (
                    <li
                      key={g.id}
                      onPointerDown={(e) => beginPointerDrag(e, g)}
                      className={`cal-detail-item ${g.status === 'done' ? 'done' : ''}`}
                    >
                      <button
                        type="button"
                        className="sym"
                        onClick={() => void db.bullets.update(g.id, { status: g.status === 'done' ? 'open' : 'done' })}
                      >
                        {g.status === 'done' ? '×' : '•'}
                      </button>
                      <span className="text yt-title" style={{ flex: 1 }}>
                        {g.text}
                      </span>
                      <TopicTag topic={g.topicId ? byId.get(g.topicId) : undefined} />
                      <button
                        type="button"
                        className="chip yt-cat-pill"
                        title={`Agendar para ${selected.slice(8, 10)}/${selected.slice(5, 7)}`}
                        onClick={() => void moveBulletToDate(g.id, selected)}
                      >
                        → Dia
                      </button>
                      <button
                        type="button"
                        className="icon-btn ghost"
                        title="Excluir"
                        onClick={() => void db.bullets.delete(g.id)}
                      >
                        ✕
                      </button>
                    </li>
                  ))}
                </ul>

                {(!data?.filteredGoals || data.filteredGoals.length === 0) && (
                  <p className="muted small" style={{ margin: '4px 0' }}>
                    Nenhuma meta sem data neste mês.
                  </p>
                )}
              </>
            )}
            </aside>
          </>
        )}
      </div>

      {/* Modal flutuante de criação rápida (padrão Google Calendar) */}
      {createOpen &&
        createPortal(
          <div
            className="cal-modal-backdrop"
            onClick={() => setCreateOpen(false)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setCreateOpen(false)
            }}
          >
            <form
              className="cal-create-modal"
              onClick={(e) => e.stopPropagation()}
              onSubmit={addQuick}
            >
              <div className="row between">
                <div className="focus-tabs" role="tablist">
                  {(
                    [
                      { id: 'event', label: '○ Evento' },
                      { id: 'task', label: '• Tarefa' },
                      { id: 'note', label: '– Nota' },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      role="tab"
                      aria-selected={newType === t.id}
                      className={`focus-tab ${newType === t.id ? 'active' : ''}`}
                      onClick={() => setNewType(t.id)}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className="yt-mini-icon"
                  onClick={() => setCreateOpen(false)}
                  title="Fechar (Esc)"
                >
                  <IconClose size={14} />
                </button>
              </div>

              <input
                ref={quickInputRef}
                autoFocus
                className="cal-modal-title-input"
                placeholder="Adicionar título"
                value={newText}
                onChange={(e) => setNewText(e.target.value)}
              />

              <div className="cal-modal-row">
                <input
                  type="date"
                  value={newDate || selected}
                  onChange={(e) => setNewDate(e.target.value)}
                  title="Data"
                />
                {newType === 'event' && (
                  <>
                    <input
                      type="time"
                      value={newTime}
                      onChange={(e) => setNewTime(e.target.value)}
                      title="Início (opcional)"
                    />
                    <span className="muted small">–</span>
                    <input
                      type="time"
                      value={newEndTime}
                      disabled={!newTime}
                      onChange={(e) => setNewEndTime(e.target.value)}
                      title="Fim (opcional)"
                    />
                  </>
                )}
              </div>

              {newType === 'event' && (
                <div className="cal-modal-row">
                  <input
                    style={{ flex: 1 }}
                    placeholder="Adicionar descrição ou local (opcional)…"
                    value={newDesc}
                    onChange={(e) => setNewDesc(e.target.value)}
                  />
                </div>
              )}

              <div className="cal-modal-row">
                {newType === 'event' && (
                  <select
                    value={newRepeat}
                    onChange={(e) => setNewRepeat(e.target.value as RepeatMode)}
                    title="Repetição automática"
                  >
                    <option value="none">Não repete</option>
                    <option value="weekly">Semanal (8x)</option>
                    <option value="monthly">Mensal (6x)</option>
                  </select>
                )}
                <TopicSelect value={activeTopicId} onChange={setTopicId} />
              </div>

              <div className="row tight" style={{ justifyContent: 'flex-end', marginTop: 4 }}>
                <button type="button" className="ghost" onClick={() => setCreateOpen(false)}>
                  Cancelar
                </button>
                <button type="submit" className="primary" disabled={!newText.trim()}>
                  Salvar
                </button>
              </div>
            </form>
          </div>,
          document.body,
        )}

      {/* Fantasma visual que acompanha o cursor ao arrastar um item (portal no body para nunca cortar) */}
      {dragGhost &&
        createPortal(
          <div className="cal-drag-ghost" style={{ left: dragGhost.x + 12, top: dragGhost.y + 10 }}>
            {dragGhost.label}
          </div>,
          document.body,
        )}
    </div>
  )
}

function CalBulletEdit({ bullet, onDone }: { bullet: Bullet; onDone: () => void }) {
  const [type, setType] = useState<BulletType>(bullet.type)
  const [text, setText] = useState(bullet.text)
  const [description, setDescription] = useState(bullet.description ?? '')
  const [date, setDate] = useState(bullet.date)
  const [time, setTime] = useState(bullet.time ?? '')
  const [endTime, setEndTime] = useState(bullet.endTime ?? '')
  const [topicId, setTopicId] = useState(bullet.topicId ?? '')

  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (!text.trim()) return
    await db.bullets.update(bullet.id, {
      type,
      text: text.trim(),
      description: description.trim() || undefined,
      date: date || bullet.date,
      topicId: topicId || undefined,
      time: type === 'event' && time ? time : undefined,
      endTime: type === 'event' && time && endTime > time ? endTime : undefined,
    })
    onDone()
  }

  return (
    <form
      className="focus-panel"
      style={{ width: '100%' }}
      onSubmit={save}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onDone()
      }}
    >
      <div className="row tight">
        <button
          type="button"
          className="journal-type-btn"
          onClick={() => setType((t) => (t === 'event' ? 'task' : t === 'task' ? 'note' : 'event'))}
        >
          {type === 'event' ? '○' : type === 'task' ? '•' : '–'}
        </button>
        <input autoFocus value={text} onChange={(e) => setText(e.target.value)} />
      </div>
      {type === 'event' && (
        <input
          placeholder="Descrição ou local (opcional)…"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          style={{ fontSize: 11, padding: '3px 6px' }}
        />
      )}
      <div className="row tight" style={{ flexWrap: 'wrap' }}>
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} style={{ width: 124, padding: '2px 5px', fontSize: 11 }} />
        {type === 'event' && (
          <>
            <input type="time" value={time} onChange={(e) => setTime(e.target.value)} style={{ width: 84, padding: '2px 5px', fontSize: 11 }} />
            {time && (
              <input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} style={{ width: 84, padding: '2px 5px', fontSize: 11 }} />
            )}
          </>
        )}
        <TopicSelect value={topicId} onChange={setTopicId} />
      </div>
      <div className="row tight" style={{ justifyContent: 'flex-end' }}>
        <button type="button" className="ghost" onClick={onDone}>
          Cancelar
        </button>
        <button type="submit" className="primary">
          Salvar
        </button>
      </div>
    </form>
  )
}
