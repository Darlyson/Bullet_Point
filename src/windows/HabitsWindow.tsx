import { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, type Habit, type HabitLog, type HabitPeriod } from '../db/db'
import { addDays, lastNDays, parseISODate, toISODate, uid, useToday, weekdayShort } from '../lib/date'
import { formatQty, habitCompletionTarget, isHabitDayDone, maxStreak, parseQty, roundQty, streak, toggleHabit } from '../lib/actions'
import { useSoftScroll } from '../lib/useSoftScroll'
import { useFocus } from '../focus/FocusContext'
import { TopicSelect, TopicTag, useTopics } from '../components/topics'
import { inTopic, useTopicFilter } from '../topics/context'
import type { WindowProps } from './types'

/** Ícones predefinidos com as cores pastéis exatas extraídas do TickTick (.icon_1cll1) */
const TICKTICK_PRESET_ICONS: { icon: string; color: string; label: string }[] = [
  { icon: '🚿', color: '#A0EFED', label: 'Tomar banho' },
  { icon: '🦷', color: '#7BC4FA', label: 'Escovar os dentes' },
  { icon: '💊', color: '#80F3CD', label: 'Remédios' },
  { icon: '💧', color: '#7BC4FA', label: 'Beber água' },
  { icon: '📚', color: '#6E81ED', label: 'Leitura' },
  { icon: '🏃', color: '#97E38B', label: 'Exercício' },
  { icon: '💪', color: '#FDB368', label: 'Treino' },
  { icon: '🧘', color: '#BF8AF5', label: 'Meditação' },
  { icon: '🍎', color: '#FF8585', label: 'Alimentação' },
  { icon: '💤', color: '#6E81ED', label: 'Dormir cedo' },
  { icon: '💻', color: '#A0EFED', label: 'Programar' },
  { icon: '🎯', color: '#FF9BAC', label: 'Foco' },
  { icon: '🎸', color: '#FEE068', label: 'Música' },
  { icon: '🧹', color: '#D7EB63', label: 'Limpeza' },
  { icon: '☀', color: '#FEE068', label: 'Acordar cedo' },
  { icon: '✍', color: '#F18BEC', label: 'Diário' },
  { icon: '🥗', color: '#97E38B', label: 'Salada' },
  { icon: '🚶', color: '#80F3CD', label: 'Caminhada' },
  { icon: '🧠', color: '#BF8AF5', label: 'Estudo' },
  { icon: '🚭', color: '#FF8585', label: 'Sem vício' },
  { icon: '☕', color: '#FDB368', label: 'Menos café' },
  { icon: '💰', color: '#FEE068', label: 'Economizar' },
  { icon: '🪴', color: '#97E38B', label: 'Plantas' },
  { icon: '🐾', color: '#FDB368', label: 'Passear com pet' },
]

const EMOJI_LIST = [
  '😀', '😎', '🥳', '🧘', '🏃', '🚴', '🏋️', '🤸', '🚿', '🛁', '🦷', '🧼',
  '💊', '🩺', '💧', '🍎', '🥗', '🥦', '🥑', '🍵', '☕', '🥛', '💤', '⏰',
  '📚', '📖', '✍', '📝', '💻', '⌨', '🎯', '🏆', '🔥', '⚡', '✨', '🌟',
  '🎸', '🎹', '🎧', '🎨', '🧹', '🧺', '🪴', '🌱', '☀', '🌙', '💰', '💎',
]

const TICKTICK_PASTEL_COLORS = [
  '#A0EFED',
  '#7BC4FA',
  '#80F3CD',
  '#97E38B',
  '#D7EB63',
  '#FEE068',
  '#FDB368',
  '#FF8585',
  '#FF9BAC',
  '#F18BEC',
  '#BF8AF5',
  '#6E81ED',
]

const PERIOD_LABELS: Record<HabitPeriod, string> = {
  morning: 'Manhã',
  afternoon: 'Tarde',
  day: 'Dia',
  night: 'Noite',
  other: 'Outros',
}
const PERIOD_ORDER: HabitPeriod[] = ['morning', 'afternoon', 'day', 'night', 'other']

const TARGET_DAYS_OPTIONS = [
  { value: 0, label: 'Para sempre' },
  { value: 7, label: '7 dias' },
  { value: 21, label: '21 dias' },
  { value: 30, label: '30 dias' },
  { value: 100, label: '100 dias' },
  { value: 365, label: '365 dias' },
]

const monthTitleFmt = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' })
const monthOnlyFmt = new Intl.DateTimeFormat('pt-BR', { month: 'long' })
const CAL_WEEKDAYS = ['dom.', 'seg.', 'ter.', 'qua.', 'qui.', 'sex.', 'sáb.']

function buildMonthCalendar(year: number, month: number) {
  const first = new Date(year, month, 1)
  const startDow = first.getDay()
  const daysInM = new Date(year, month + 1, 0).getDate()
  const totalCells = Math.ceil((startDow + daysInM) / 7) * 7
  const start = new Date(year, month, 1 - startDow)
  const cells: { iso: string; day: number; inMonth: boolean }[] = []
  for (let i = 0; i < totalCells; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)
    cells.push({
      iso: toISODate(d),
      day: d.getDate(),
      inMonth: d.getMonth() === month,
    })
  }
  return cells
}

/**
 * Anel SVG com a matemática exata do TickTick:
 * viewBox="-25 -25 400 400", r="175", circunferência = 1100,
 * stroke-dashoffset = 1100 * (1 - pct).
 */
function TickTickCircleProgress({
  pct,
  size = 24,
  strokeWidth = 55,
  color = '#526095',
}: {
  pct: number
  size?: number
  strokeWidth?: number
  color?: string
}) {
  const clamped = Math.max(0, Math.min(1, pct))
  const dashoffset = Math.round(1100 * (1 - clamped))
  return (
    <svg width={size} height={size} viewBox="-25 -25 400 400" className="tt-svg-ring">
      <circle stroke="rgba(255, 255, 255, 0.14)" cx="175" cy="175" r="175" strokeWidth={strokeWidth} fill="none" />
      {clamped > 0 && (
        <circle
          stroke={color}
          transform="rotate(-90 175 175)"
          cx="175"
          cy="175"
          r="175"
          strokeDasharray="1100"
          strokeWidth={strokeWidth}
          strokeDashoffset={dashoffset}
          strokeLinecap="round"
          fill="none"
          style={{ transition: 'stroke-dashoffset 0.45s ease-out' }}
        />
      )}
    </svg>
  )
}

/**
 * Bolinha de check-in de um dia (nos cards de 7 dias e no calendário mensal `.kalendae`),
 * com os 4 estados visuais exatos extraídos do DOM do TickTick:
 * 1. Dia futuro (`date > today`): desabilitado (`cursor: not-allowed`)
 * 2. Não marcado (`value === 0`): círculo cinza clicável
 * 3. Parcialmente concluído (`0 < value < goal`): anel circular SVG com `stroke-dashoffset`
 * 4. 100% concluído (`value >= goal`): círculo preenchido com a cor pastel do hábito e o ícone dentro (`.icon_1cll1`)
 */
function HabitCheckinCircle({
  habit,
  date,
  today,
  value,
  size = 20,
  showIconWhenFull = false,
  onClick,
}: {
  habit: Habit
  date: string
  today: string
  value: number
  size?: number
  showIconWhenFull?: boolean
  onClick: () => void
}) {
  const isFuture = date > today
  const goal = Math.max(0.01, roundQty(habit.dailyGoal ?? 1))
  const minTarget = habitCompletionTarget(habit)
  const hasMin = minTarget < goal - 1e-6
  const step = Math.max(0.01, roundQty(habit.dailyStep ?? 1))
  const pct = Math.min(1, value / goal)
  const isFull = value >= goal - 1e-6
  const isMinMet = hasMin && !isFull && value >= minTarget - 1e-6
  const isPartial = value > 0 && !isFull

  const title = isFuture
    ? `${date} (data futura)`
    : isMinMet
      ? `${habit.name} em ${date}: ${formatQty(value)}/${formatQty(goal)} ${habit.unit || 'Contagem'} (mínimo ${formatQty(minTarget)} atingido ✓)`
      : goal > 1 || step < goal || hasMin
        ? `${habit.name} em ${date}: ${formatQty(value)}/${formatQty(goal)} ${habit.unit || 'Contagem'}${hasMin ? ` (mín. ${formatQty(minTarget)})` : ''}`
        : `${habit.name} em ${date}`

  return (
    <button
      type="button"
      disabled={isFuture}
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
      onDoubleClick={(e) => e.stopPropagation()}
      title={title}
      className={`tt-checkin-circle ${isFull ? 'full' : isMinMet ? 'partial min-met' : isPartial ? 'partial' : 'empty'} ${isFuture ? 'future' : ''}`}
      style={{
        width: size,
        height: size,
        ...(isFull ? { backgroundColor: habit.color } : {}),
      }}
    >
      {isFull && showIconWhenFull && (
        <span className="tt-circle-icon" style={{ fontSize: Math.round(size * 0.54) }}>
          {habit.icon || '✔'}
        </span>
      )}
      {isPartial && (
        <>
          <TickTickCircleProgress pct={pct} size={size} strokeWidth={55} color={isMinMet ? '#0ca30c' : habit.color} />
          {isMinMet && <span className="tt-min-check">✓</span>}
        </>
      )}
    </button>
  )
}

export default function HabitsWindow({ win, setConfig }: WindowProps) {
  const global = useTopicFilter().topicId
  const filter = global || ((win.config?.topicId as string) ?? '')
  const viewMode = (win.config?.viewMode as 'grid' | 'list') ?? 'list'
  const showDetail = (win.config?.showDetail as boolean | undefined) ?? true

  const { byId } = useTopics()
  const focus = useFocus()
  const mainScrollRef = useSoftScroll<HTMLDivElement>(18)
  const detailScrollRef = useSoftScroll<HTMLElement>(18)
  const today = useToday()
  const [weekOffset, setWeekOffset] = useState(0)
  const endDay = weekOffset === 0 ? today : addDays(today, weekOffset * 7)
  const days = useMemo(() => lastNDays(7, endDay), [endDay])

  // Menu "Hábito ▾" no topo esquerdo: 'active' (Ativo) vs 'archived' (Arquivado)
  const [statusView, setStatusView] = useState<'active' | 'archived'>('active')
  const [statusMenuOpen, setStatusMenuOpen] = useState(false)
  const [detailMenuPos, setDetailMenuPos] = useState<{ top: number; right: number } | null>(null)
  const closeDetailMenu = () => setDetailMenuPos(null)
  const [showBestStreak, setShowBestStreak] = useState(false)

  const [selectedId, setSelectedId] = useState<string>('')
  const [collapsedPeriods, setCollapsedPeriods] = useState<Record<string, boolean>>({})
  const [modalState, setModalState] = useState<{ habit?: Habit; defaultPeriod?: HabitPeriod } | null>(null)

  const todayDate = parseISODate(today)
  const [calYear, setCalYear] = useState(() => todayDate.getFullYear())
  const [calMonth, setCalMonth] = useState(() => todayDate.getMonth())

  const data = useLiveQuery(async () => {
    const all = (await db.habits.toArray()).sort((a, b) => a.createdAt - b.createdAt)
    const logs = await db.habitLogs.toArray()

    // Mapa por hábito -> Map<YYYY-MM-DD, HabitLog>
    const logsByHabit = new Map<string, Map<string, HabitLog>>()
    for (const l of logs) {
      if (!logsByHabit.has(l.habitId)) logsByHabit.set(l.habitId, new Map())
      logsByHabit.get(l.habitId)!.set(l.date, l)
    }
    return { all, logsByHabit }
  }, [])

  if (!data) return null
  const { logsByHabit } = data

  const activeHabits = data.all.filter((h) => !h.archived && inTopic(h.topicId, filter))
  const archivedHabits = data.all.filter((h) => h.archived && inTopic(h.topicId, filter))
  const visibleHabits = statusView === 'active' ? activeHabits : archivedHabits
  const selectedHabit = visibleHabits.find((h) => h.id === selectedId) ?? visibleHabits[0] ?? null

  /** Conjunto de datas concluídas (atingiu `dailyMin` se configurado, ou `dailyGoal`) */
  function getCompletedSet(h: Habit): Set<string> {
    const map = logsByHabit.get(h.id)
    if (!map) return new Set()
    const goal = Math.max(0.01, roundQty(h.dailyGoal ?? 1))
    const set = new Set<string>()
    for (const [dt, log] of map.entries()) {
      if (isHabitDayDone(h, log.value ?? goal)) set.add(dt)
    }
    return set
  }

  function getDayValue(h: Habit, iso: string): number {
    const log = logsByHabit.get(h.id)?.get(iso)
    if (!log) return 0
    return roundQty(log.value ?? Math.max(0.01, roundQty(h.dailyGoal ?? 1)))
  }

  const groups = PERIOD_ORDER.map((period) => ({
    period,
    label: PERIOD_LABELS[period],
    items: visibleHabits.filter((h) => (h.period ?? 'day') === period),
  })).filter((g) => g.items.length > 0)

  async function deleteForever(h: Habit) {
    if (!confirm(`Deletar definitivamente o hábito "${h.name}" e todo o histórico dele?`)) return
    await db.transaction('rw', db.habits, db.habitLogs, async () => {
      const logs = await db.habitLogs.where('habitId').equals(h.id).toArray()
      for (const l of logs) await db.habitLogs.delete(l.id)
      await db.habits.delete(h.id)
    })
    closeDetailMenu()
  }

  function startFocusForHabit(h: Habit) {
    focus.update({
      label: h.name,
      topicId: h.topicId ?? focus.state.topicId,
    })
    focus.start()
    closeDetailMenu()
  }

  async function addThoughtForToday(h: Habit) {
    closeDetailMenu()
    const existing = await db.habitLogs.where('[habitId+date]').equals([h.id, today]).first()
    const note = prompt(`Pensamento de check-in hoje para "${h.name}":`, existing?.note ?? '')
    if (note === null) return
    const goal = Math.max(1, h.dailyGoal ?? 1)
    if (existing) {
      await db.habitLogs.update(existing.id, { note: note.trim() || undefined })
    } else if (note.trim()) {
      await db.habitLogs.add({ id: uid(), habitId: h.id, date: today, value: goal, note: note.trim() })
    }
  }

  const isCurrentCalMonth = calYear === todayDate.getFullYear() && calMonth === todayDate.getMonth()
  function shiftCalMonth(delta: number) {
    if (delta > 0 && isCurrentCalMonth) return
    const d = new Date(calYear, calMonth + delta, 1)
    setCalYear(d.getFullYear())
    setCalMonth(d.getMonth())
  }

  // Estatísticas completas do hábito selecionado para o painel direito (.rightView_9bTz2)
  const selectedGoal = Math.max(0.01, roundQty(selectedHabit?.dailyGoal ?? 1))
  const selectedMin = habitCompletionTarget(selectedHabit ?? undefined)
  const selectedHasMin = selectedMin < selectedGoal - 1e-6
  const selectedUnit = selectedHabit?.unit || 'Contagem'
  const selectedCompletedSet = selectedHabit ? getCompletedSet(selectedHabit) : new Set<string>()
  const selectedLogsMap = selectedHabit ? (data.logsByHabit.get(selectedHabit.id) ?? new Map<string, HabitLog>()) : new Map<string, HabitLog>()

  const monthPrefix = `${calYear}-${String(calMonth + 1).padStart(2, '0')}-`
  const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate()
  const elapsedMonthDays = isCurrentCalMonth ? todayDate.getDate() : daysInMonth

  let monthlyCheckinDays = 0
  let monthlyTotalAmount = 0
  let allTimeTotalAmount = 0
  const monthThoughts: { date: string; note: string }[] = []

  for (const [dt, log] of selectedLogsMap.entries()) {
    const val = roundQty(log.value ?? selectedGoal)
    allTimeTotalAmount = roundQty(allTimeTotalAmount + val)
    if (dt.startsWith(monthPrefix)) {
      monthlyTotalAmount = roundQty(monthlyTotalAmount + val)
      if (isHabitDayDone(selectedHabit ?? undefined, val)) monthlyCheckinDays++
      if (log.note) monthThoughts.push({ date: dt, note: log.note })
    }
  }
  monthThoughts.sort((a, b) => b.date.localeCompare(a.date))

  const monthlyRate = elapsedMonthDays > 0 ? Math.min(100, Math.round((monthlyCheckinDays / elapsedMonthDays) * 100)) : 0
  const totalCheckinDays = selectedCompletedSet.size
  const curStreak = selectedHabit ? streak(selectedCompletedSet, today) : 0
  const bestStreak = selectedHabit ? maxStreak(selectedCompletedSet) : 0
  const calCells = buildMonthCalendar(calYear, calMonth)

  // Dados do gráfico "Metas diárias (Contagem)" do mês visível — suporta inteiros e frações
  const monthDayNumbers = Array.from({ length: daysInMonth }, (_, i) => {
    const dNum = i + 1
    const iso = `${monthPrefix}${String(dNum).padStart(2, '0')}`
    const val = selectedHabit ? getDayValue(selectedHabit, iso) : 0
    return { dNum, iso, val }
  })
  const maxMonthVal = monthDayNumbers.reduce((m, d) => Math.max(m, d.val), 0)
  const chartMaxY = roundQty(Math.max(selectedGoal * 1.25, maxMonthVal, 1))
  const chartTicks = [
    { val: chartMaxY, pct: 100, isGoal: false },
    { val: selectedGoal, pct: Math.min(100, (selectedGoal / chartMaxY) * 100), isGoal: true },
    { val: roundQty(selectedGoal / 2), pct: Math.min(100, (selectedGoal / 2 / chartMaxY) * 100), isGoal: false },
    { val: 0, pct: 0, isGoal: false },
  ]

  return (
    <div className="tt-habits-layout" onClick={() => { setStatusMenuOpen(false); closeDetailMenu() }}>
      {/* ==================== COLUNA ESQUERDA (#task-list-view) ==================== */}
      <div ref={mainScrollRef} className="tt-habits-main">
        {/* Header (header.tl-bar) */}
        <header className="tt-tl-bar">
          <div className="row tight" style={{ minWidth: 0, flex: 1 }}>
            <div className="menu-wrap" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                className="tt-project-title-btn"
                onClick={() => setStatusMenuOpen((o) => !o)}
              >
                <h5>{statusView === 'active' ? 'Hábito' : 'Arquivados'}</h5>
                <span className="tt-caret">▾</span>
              </button>
              {statusMenuOpen && (
                <div className="menu tt-dropdown">
                  <button
                    type="button"
                    className={statusView === 'active' ? 'active' : ''}
                    onClick={() => { setStatusView('active'); setStatusMenuOpen(false) }}
                  >
                    <span>Ativo ({activeHabits.length})</span>
                    {statusView === 'active' && <span>✓</span>}
                  </button>
                  <button
                    type="button"
                    className={statusView === 'archived' ? 'active' : ''}
                    onClick={() => { setStatusView('archived'); setStatusMenuOpen(false) }}
                  >
                    <span>Arquivado ({archivedHabits.length})</span>
                    {statusView === 'archived' && <span>✓</span>}
                  </button>
                </div>
              )}
            </div>

            <TopicSelect
              allowAll
              className="tt-topic-select"
              value={filter}
              disabled={!!global}
              title={global ? 'Filtro global ativo (barra de cima)' : 'Filtrar hábitos por tópico'}
              onChange={(v) => setConfig({ topicId: v })}
            />
          </div>

          {/* Ferramenta pincel que abre para baixo no hover (sem precisar de scroll horizontal) */}
          <div className="tt-tools-hover" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="icon-btn ghost tt-tools-trigger"
              title="Ferramentas de hábitos (passe o mouse)"
              onClick={() => setModalState({})}
            >
              🖌
            </button>
            <div className="tt-tools-drop">
              <button
                type="button"
                className="tt-tool-item"
                title="Adicionar hábito"
                onClick={() => setModalState({})}
              >
                <span className="tt-tool-ic">＋</span>
                <span>Novo hábito</span>
              </button>
              <button
                type="button"
                className="tt-tool-item"
                title={viewMode === 'list' ? 'Visualização em Cards (Grade)' : 'Visualização em Lista'}
                onClick={() => setConfig({ viewMode: viewMode === 'list' ? 'grid' : 'list' })}
              >
                <span className="tt-tool-ic">{viewMode === 'list' ? '⊞' : '☷'}</span>
                <span>{viewMode === 'list' ? 'Modo Grade' : 'Modo Lista'}</span>
              </button>
              {selectedHabit && (
                <button
                  type="button"
                  className={`tt-tool-item ${showDetail ? 'active' : ''}`}
                  title={showDetail ? 'Ocultar painel lateral de detalhes' : 'Mostrar painel lateral de detalhes'}
                  onClick={() => setConfig({ showDetail: !showDetail })}
                >
                  <span className="tt-tool-ic">◨</span>
                  <span>{showDetail ? 'Ocultar painel' : 'Mostrar painel'}</span>
                </button>
              )}
            </div>
          </div>
        </header>

        {/* Faixa superior de 7 dias com anel circular SVG (r=175, dasharray=1100) */}
        <div className="tt-week-strip">
          <button
            type="button"
            className="icon-btn ghost"
            onClick={() => setWeekOffset((w) => w - 1)}
            title="7 dias anteriores"
          >
            ‹
          </button>
          <div className="tt-week-days">
            {days.map((d) => {
              const dayNum = Number(d.slice(8, 10))
              const doneCount = activeHabits.filter((h) => getCompletedSet(h).has(d)).length
              const pct = activeHabits.length > 0 ? doneCount / activeHabits.length : 0
              const isToday = d === today
              return (
                <div
                  key={d}
                  className={`tt-week-day ${isToday ? 'today' : ''}`}
                  title={`${d}: ${doneCount}/${activeHabits.length} hábitos concluídos`}
                >
                  <span className="tt-dow">{weekdayShort(d)}.</span>
                  <span className="tt-dnum">{dayNum}</span>
                  <div className="tt-ring-box">
                    <TickTickCircleProgress
                      pct={pct}
                      size={24}
                      strokeWidth={60}
                      color={pct >= 1 && activeHabits.length > 0 ? '#0ca30c' : '#526095'}
                    />
                  </div>
                </div>
              )
            })}
          </div>
          <div className="row tight">
            {weekOffset !== 0 && (
              <button type="button" className="chip" onClick={() => setWeekOffset(0)}>
                Hoje
              </button>
            )}
            <button
              type="button"
              className="icon-btn ghost"
              disabled={weekOffset >= 0}
              onClick={() => setWeekOffset((w) => Math.min(0, w + 1))}
              title="Próximos 7 dias"
            >
              ›
            </button>
          </div>
        </div>

        {/* Seções (Manhã, Tarde, Dia, Noite, Outros) e Cards (Modo Lista 60px / Modo Grade 110px) */}
        {visibleHabits.length === 0 ? (
          <div className="tt-empty muted">
            {statusView === 'archived'
              ? 'Nenhum hábito arquivado.'
              : filter
                ? 'Nenhum hábito neste tópico.'
                : 'Nenhum hábito ainda. Clique em "＋" no topo para criar.'}
          </div>
        ) : (
          <div className="tt-groups">
            {groups.map((g) => {
              const collapsed = !!collapsedPeriods[g.period]
              return (
                <div key={g.period} className="tt-group">
                  <div className="tt-section-header">
                    <button
                      type="button"
                      className="tt-group-header"
                      onClick={() => setCollapsedPeriods((p) => ({ ...p, [g.period]: !collapsed }))}
                    >
                      <span className="tt-triangle">{collapsed ? '▸' : '▾'}</span>
                      <strong>{g.label}</strong>
                      <span className="tt-section-count">{g.items.length}</span>
                    </button>
                    <button
                      type="button"
                      className="icon-btn ghost tt-section-add"
                      title={`Adicionar hábito em ${g.label}`}
                      onClick={() => setModalState({ defaultPeriod: g.period })}
                    >
                      ＋
                    </button>
                  </div>

                  {!collapsed && (
                    <div className={viewMode === 'grid' ? 'tt-cards-grid' : 'tt-cards-list'}>
                      {g.items.map((h) => {
                        const completedSet = getCompletedSet(h)
                        const hStreak = streak(completedSet, today)
                        const isSelected = selectedHabit?.id === h.id
                        const topic = h.topicId ? byId.get(h.topicId) : undefined

                        return (
                          <div
                            key={h.id}
                            className={`tt-habit-card ${viewMode} ${isSelected ? 'selected' : ''}`}
                            onClick={() => setSelectedId(h.id)}
                          >
                            {viewMode === 'list' ? (
                              <>
                                <span
                                  className="tt-icon-badge"
                                  style={{ backgroundColor: h.color }}
                                >
                                  {h.icon || '✔'}
                                </span>
                                <div className="tt-list-body">
                                  <div className="tt-list-top">
                                    <p className="tt-habit-title">{h.name}</p>
                                    <TopicTag topic={topic} />
                                  </div>
                                  <div className="tt-list-bottom">
                                    <div className="tt-habit-sub">
                                      <span title="Total de dias com check-in">
                                        <span className="tt-bolt">⚡</span> {completedSet.size}{' '}
                                        {completedSet.size === 1 ? 'dia' : 'dias'}
                                      </span>
                                      <span title="Sequência atual">
                                        <span className="tt-flame">🔥</span> {hStreak}{' '}
                                        {hStreak === 1 ? 'dia' : 'dias'}
                                      </span>
                                    </div>
                                    <div
                                      className="tt-card-dots"
                                      onClick={(e) => e.stopPropagation()}
                                      onDoubleClick={(e) => e.stopPropagation()}
                                    >
                                      {days.map((d) => (
                                        <HabitCheckinCircle
                                          key={d}
                                          habit={h}
                                          date={d}
                                          today={today}
                                          value={getDayValue(h, d)}
                                          size={17}
                                          showIconWhenFull={false}
                                          onClick={() => void toggleHabit(h.id, d, h)}
                                        />
                                      ))}
                                    </div>
                                  </div>
                                </div>
                              </>
                            ) : (
                              <>
                                <div className="tt-card-info">
                                  <span
                                    className="tt-icon-badge"
                                    style={{ backgroundColor: h.color }}
                                  >
                                    {h.icon || '✔'}
                                  </span>
                                  <div className="tt-habit-meta">
                                    <div className="tt-list-top">
                                      <p className="tt-habit-title">{h.name}</p>
                                      <TopicTag topic={topic} />
                                    </div>
                                    <div className="tt-habit-sub">
                                      <span title="Total de dias com check-in">
                                        <span className="tt-bolt">⚡</span> {completedSet.size}{' '}
                                        {completedSet.size === 1 ? 'dia' : 'dias'}
                                      </span>
                                      <span title="Sequência atual">
                                        <span className="tt-flame">🔥</span> {hStreak}{' '}
                                        {hStreak === 1 ? 'dia' : 'dias'}
                                      </span>
                                    </div>
                                  </div>
                                </div>

                                <div
                                  className="tt-card-dots"
                                  onClick={(e) => e.stopPropagation()}
                                  onDoubleClick={(e) => e.stopPropagation()}
                                >
                                  {days.map((d) => (
                                    <HabitCheckinCircle
                                      key={d}
                                      habit={h}
                                      date={d}
                                      today={today}
                                      value={getDayValue(h, d)}
                                      size={18}
                                      showIconWhenFull={false}
                                      onClick={() => void toggleHabit(h.id, d, h)}
                                    />
                                  ))}
                                </div>
                              </>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* ==================== PAINEL DIREITO (.rightView_9bTz2) ==================== */}
      {showDetail && selectedHabit && (
        <aside ref={detailScrollRef} className="tt-habit-detail">
          {/* Header do Hábito Selecionado + Menu ⋯ */}
          <header className="tt-detail-header">
            <div className="row tight" style={{ minWidth: 0, flex: 1 }}>
              <span className="tt-icon-badge" style={{ backgroundColor: selectedHabit.color }}>
                {selectedHabit.icon || '✔'}
              </span>
              <strong className="tt-detail-title">{selectedHabit.name}</strong>
            </div>

            <div className="menu-wrap" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                className="icon-btn ghost"
                title="Mais opções"
                onClick={(e) => {
                  if (detailMenuPos) {
                    closeDetailMenu()
                  } else {
                    const r = e.currentTarget.getBoundingClientRect()
                    setDetailMenuPos({ top: r.bottom + 4, right: Math.max(8, window.innerWidth - r.right) })
                  }
                }}
              >
                ⋯
              </button>
              {detailMenuPos &&
                createPortal(
                  <>
                    <div
                      style={{ position: 'fixed', inset: 0, zIndex: 9998 }}
                      onClick={closeDetailMenu}
                    />
                    <div
                      className="menu right tt-dropdown"
                      style={{
                        position: 'fixed',
                        top: detailMenuPos.top,
                        right: detailMenuPos.right,
                        left: 'auto',
                        zIndex: 9999,
                      }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          closeDetailMenu()
                          setModalState({ habit: selectedHabit })
                        }}
                      >
                        <span className="win-icon">✎</span>
                        <span>Editar</span>
                      </button>
                      <button type="button" onClick={() => startFocusForHabit(selectedHabit)}>
                        <span className="win-icon">⏱</span>
                        <span>Começar o foco</span>
                      </button>
                      <button type="button" onClick={() => void addThoughtForToday(selectedHabit)}>
                        <span className="win-icon">💬</span>
                        <span>Registrar pensamento de hoje</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          closeDetailMenu()
                          void db.habits.update(selectedHabit.id, { archived: !selectedHabit.archived })
                        }}
                      >
                        <span className="win-icon">📦</span>
                        <span>{selectedHabit.archived ? 'Desarquivar' : 'Arquivar'}</span>
                      </button>
                      <button
                        type="button"
                        className="error"
                        onClick={() => void deleteForever(selectedHabit)}
                      >
                        <span className="win-icon">🗑</span>
                        <span>Deletar</span>
                      </button>
                    </div>
                  </>,
                  document.body,
                )}
            </div>
          </header>

          {/* 6 Cartões de Estatísticas em Grade 2x3 (com toggle Sequência Atual <-> Melhor Sequência) */}
          <div className="tt-stats-grid">
            <div className="tt-stat-card">
              <div className="tt-stat-head">
                <span className="tt-stat-ic good">✓</span>
                <span>Registros mensais</span>
              </div>
              <div className="tt-stat-val">
                <strong>{monthlyCheckinDays}</strong>
                <small>{monthlyCheckinDays === 1 ? 'Dia' : 'Dias'}</small>
              </div>
            </div>

            <div className="tt-stat-card">
              <div className="tt-stat-head">
                <span className="tt-stat-ic bolt">⚡</span>
                <span>Total de check-ins</span>
              </div>
              <div className="tt-stat-val">
                <strong>{totalCheckinDays}</strong>
                <small>{totalCheckinDays === 1 ? 'Dia' : 'Dias'}</small>
              </div>
            </div>

            <div className="tt-stat-card">
              <div className="tt-stat-head">
                <span className="tt-stat-ic warn">◎</span>
                <span>Taxa de check-in mensal</span>
              </div>
              <div className="tt-stat-val">
                <strong>{monthlyRate}</strong>
                <small>%</small>
              </div>
            </div>

            <div
              className="tt-stat-card clickable"
              onClick={() => setShowBestStreak((s) => !s)}
              title="Clique para alternar entre Sequência atual e Melhor sequência"
            >
              <div className="tt-stat-head">
                <span className="tt-stat-ic flame">🔥</span>
                <span>{showBestStreak ? 'Melhor sequência' : 'Sequência atual'}</span>
                <span className="tt-switch-ic">⇄</span>
              </div>
              <div className="tt-stat-val">
                <strong>{showBestStreak ? bestStreak : curStreak}</strong>
                <small>{(showBestStreak ? bestStreak : curStreak) === 1 ? 'Dia' : 'Dias'}</small>
              </div>
            </div>

            <div className="tt-stat-card">
              <div className="tt-stat-head">
                <span className="tt-stat-ic">📊</span>
                <span>Conclusão mensal</span>
              </div>
              <div className="tt-stat-val">
                <strong>{formatQty(monthlyTotalAmount)}</strong>
                <small>{selectedUnit}</small>
              </div>
            </div>

            <div className="tt-stat-card">
              <div className="tt-stat-head">
                <span className="tt-stat-ic">📈</span>
                <span>Quantidade total concluída.</span>
              </div>
              <div className="tt-stat-val">
                <strong>{formatQty(allTimeTotalAmount)}</strong>
                <small>{selectedUnit}</small>
              </div>
            </div>
          </div>

          {/* Calendário Mensal (.kalendae) com os 4 estados de cada dia */}
          <div className="tt-month-box">
            <div className="row between tt-k-title">
              <button type="button" className="icon-btn ghost" onClick={() => shiftCalMonth(-1)} title="Mês anterior">
                ‹
              </button>
              <strong className="cap small">{monthTitleFmt.format(new Date(calYear, calMonth, 1))}</strong>
              <button
                type="button"
                className="icon-btn ghost"
                disabled={isCurrentCalMonth}
                onClick={() => shiftCalMonth(1)}
                title="Próximo mês"
              >
                ›
              </button>
            </div>

            <div className="tt-cal-grid">
              {CAL_WEEKDAYS.map((w) => (
                <div key={w} className="tt-cal-dow">
                  {w}
                </div>
              ))}
              {calCells.map((c) => {
                const val = getDayValue(selectedHabit, c.iso)
                const isToday = c.iso === today
                return (
                  <div
                    key={c.iso}
                    className={`tt-cal-cell ${c.inMonth ? '' : 'out'} ${isToday ? 'today' : ''}`}
                  >
                    <span className="tt-cal-num">{c.day}</span>
                    <HabitCheckinCircle
                      habit={selectedHabit}
                      date={c.iso}
                      today={today}
                      value={val}
                      size={17}
                      showIconWhenFull={true}
                      onClick={() => void toggleHabit(selectedHabit.id, c.iso, selectedHabit)}
                    />
                  </div>
                )
              })}
            </div>
          </div>

          {/* Gráfico "Metas diárias (Contagem)" do mês */}
          <div className="tt-month-box">
            <div className="row tight">
              <strong className="small">Metas diárias</strong>
              <span className="muted small">({selectedUnit})</span>
            </div>
            <div className="tt-daily-chart">
              <div className="tt-chart-plot-row">
                <div className="tt-chart-yaxis">
                  {chartTicks.map((tk, idx) => (
                    <span
                      key={idx}
                      className={`tt-chart-ytick ${tk.isGoal ? 'goal-val' : ''}`}
                      style={{ bottom: `${tk.pct}%` }}
                    >
                      {formatQty(tk.val)}
                    </span>
                  ))}
                </div>
                <div className="tt-chart-bars-wrap">
                  <div
                    className="tt-chart-goal-line"
                    style={{ bottom: `${Math.min(100, (selectedGoal / chartMaxY) * 100)}%` }}
                    title={`Meta ideal: ${formatQty(selectedGoal)} ${selectedUnit}`}
                  />
                  {selectedHasMin && (
                    <div
                      className="tt-chart-min-line"
                      style={{ bottom: `${Math.min(100, (selectedMin / chartMaxY) * 100)}%` }}
                      title={`Mínimo para concluir: ${formatQty(selectedMin)} ${selectedUnit}`}
                    />
                  )}
                  <div className="tt-chart-bars" style={{ gridTemplateColumns: `repeat(${daysInMonth}, minmax(0, 1fr))` }}>
                    {monthDayNumbers.map((d) => {
                      const hPct = Math.min(100, (d.val / chartMaxY) * 100)
                      return (
                        <div key={d.iso} className="tt-chart-col" title={`Dia ${d.dNum}: ${formatQty(d.val)} ${selectedUnit}`}>
                          {d.val > 0 && (
                            <div
                              className="tt-chart-bar-fill"
                              style={{ height: `${hPct}%`, backgroundColor: selectedHabit.color }}
                            />
                          )}
                        </div>
                      )
                    })}
                  </div>
                </div>
              </div>
              <div className="tt-chart-xrow" style={{ gridTemplateColumns: `repeat(${daysInMonth}, minmax(0, 1fr))` }}>
                {monthDayNumbers.map((d) => (
                  <span key={d.iso} className="tt-chart-xlab">
                    {d.dNum === 1 || d.dNum % 5 === 1 || d.dNum === daysInMonth ? d.dNum : ''}
                  </span>
                ))}
              </div>
            </div>
          </div>

          {/* Log de hábito no mês */}
          <div className="tt-month-box">
            <div className="row between">
              <strong className="small">
                Log de hábito em {monthOnlyFmt.format(new Date(calYear, calMonth, 1))}
              </strong>
              <button
                type="button"
                className="icon-btn ghost"
                title="Adicionar pensamento de hoje"
                onClick={() => void addThoughtForToday(selectedHabit)}
              >
                ＋
              </button>
            </div>
            {monthThoughts.length === 0 ? (
              <p className="muted small" style={{ margin: 0 }}>
                Ainda não há pensamentos de check-in para compartilhar este mês
              </p>
            ) : (
              <ul className="plain tt-thought-list">
                {monthThoughts.map((t) => (
                  <li key={t.date}>
                    <small className="muted">{t.date.slice(8, 10)}/{t.date.slice(5, 7)}</small>
                    <span>{t.note}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </aside>
      )}

      {/* ==================== MODAL DE CRIAR / EDITAR (.habitModal_1UNDC) ==================== */}
      {modalState && (
        <HabitModal
          habit={modalState.habit}
          defaultPeriod={modalState.defaultPeriod}
          defaultTopicId={global}
          onClose={() => setModalState(null)}
        />
      )}
    </div>
  )
}

function HabitModal({
  habit,
  defaultPeriod,
  defaultTopicId,
  onClose,
}: {
  habit?: Habit
  defaultPeriod?: HabitPeriod
  defaultTopicId: string
  onClose: () => void
}) {
  const { byId } = useTopics()
  const [name, setName] = useState(habit?.name ?? '')
  const [icon, setIcon] = useState(habit?.icon ?? TICKTICK_PRESET_ICONS[0].icon)
  const [color, setColor] = useState(
    habit?.color ??
      (defaultTopicId ? byId.get(defaultTopicId)?.color : undefined) ??
      TICKTICK_PRESET_ICONS[0].color,
  )
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pickerTab, setPickerTab] = useState<'icon' | 'emoji' | 'text'>('icon')
  const [emojiSearch, setEmojiSearch] = useState('')
  const [textBadge, setTextBadge] = useState(habit?.icon && habit.icon.length <= 2 ? habit.icon : 'A')

  const [period, setPeriod] = useState<HabitPeriod>(habit?.period ?? defaultPeriod ?? 'day')
  const [topicId, setTopicId] = useState(habit?.topicId ?? defaultTopicId)
  const [target, setTarget] = useState(habit?.targetPerWeek ?? 7)

  const initialGoal = habit?.dailyGoal ?? 2
  const initialMin = habit?.dailyMin
  const initialStep = habit?.dailyStep ?? 1
  const [goalMode, setGoalMode] = useState<'all' | 'quant' | 'min'>(
    initialMin && initialMin > 0 && initialMin < initialGoal
      ? 'min'
      : (habit?.dailyGoal ?? 1) > 1 || (habit?.dailyStep ?? 1) < (habit?.dailyGoal ?? 1)
        ? 'quant'
        : 'all',
  )
  const [dailyGoalStr, setDailyGoalStr] = useState(() => formatQty(initialGoal))
  const [dailyMinStr, setDailyMinStr] = useState(() => formatQty(initialMin ?? 1))
  const [dailyStepStr, setDailyStepStr] = useState(() => formatQty(initialStep))
  const [unit, setUnit] = useState(habit?.unit ?? 'Contagem')
  const [startDate, setStartDate] = useState(
    habit?.startDate ?? (habit ? toISODate(new Date(habit.createdAt)) : toISODate()),
  )
  const [reminders, setReminders] = useState<string[]>(habit?.reminders ?? [])
  const [newReminderTime, setNewReminderTime] = useState('08:00')
  const [targetDays, setTargetDays] = useState(habit?.targetDays ?? 0)
  const [recordEnable, setRecordEnable] = useState(Boolean(habit?.recordEnable))

  const parsedGoal = parseQty(dailyGoalStr) ?? 2
  const parsedMin = parseQty(dailyMinStr) ?? 1
  const parsedStep = parseQty(dailyStepStr) ?? 1

  function addReminder() {
    const t = newReminderTime.trim()
    if (!t || reminders.includes(t)) return
    if ('Notification' in window && Notification.permission === 'default') {
      void Notification.requestPermission()
    }
    setReminders([...reminders, t].sort())
  }

  function removeReminder(t: string) {
    setReminders(reminders.filter((r) => r !== t))
  }

  function handleTopicChange(nextId: string) {
    setTopicId(nextId)
    const t = nextId ? byId.get(nextId) : undefined
    if (t) setColor(t.color)
  }

  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (!name.trim()) return
    const isCountMode = goalMode === 'quant' || goalMode === 'min'
    const finalGoal = isCountMode ? Math.max(0.01, parsedGoal) : 1
    const finalStep = isCountMode ? Math.max(0.01, Math.min(finalGoal, parsedStep)) : 1
    const finalMin =
      goalMode === 'min' ? Math.max(0.01, Math.min(finalGoal, parsedMin)) : undefined
    const cleanStart = startDate || toISODate()
    const createdTimestamp = parseISODate(cleanStart).getTime()
    const patch = {
      name: name.trim(),
      icon: icon.trim() || '✔',
      color,
      period,
      topicId: topicId || undefined,
      targetPerWeek: target,
      dailyGoal: finalGoal,
      dailyMin: finalMin,
      dailyStep: finalStep,
      unit: unit.trim() || 'Contagem',
      startDate: cleanStart,
      reminders: reminders.length > 0 ? reminders : undefined,
      targetDays,
      recordEnable,
    }
    if (habit) {
      await db.habits.update(habit.id, patch)
    } else {
      await db.habits.add({
        id: uid(),
        ...patch,
        archived: false,
        createdAt: Number.isFinite(createdTimestamp) ? createdTimestamp : Date.now(),
      })
    }
    onClose()
  }

  return createPortal(
    <div className="overlay center" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        className="dialog tt-habit-modal"
        onSubmit={save}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
      >
        <div className="row between">
          <h3>{habit ? 'Editar hábito' : 'Novo hábito'}</h3>
          <button type="button" className="icon-btn ghost" onClick={onClose}>
            ✕
          </button>
        </div>

        {/* Linha 1: Seletor de ícone circular (36x36 com lápis) + Input de nome */}
        <div className="tt-form-row">
          <div className="tt-icon-trigger-wrap">
            <button
              type="button"
              className="tt-icon-badge lg"
              style={{ backgroundColor: color }}
              onClick={() => setPickerOpen((o) => !o)}
              title="Escolher ícone, emoji ou texto e cor"
            >
              <span>{icon || '✔'}</span>
              <span className="tt-icon-edit-badge">✎</span>
            </button>

            {pickerOpen && (
              <div className="tt-icon-popover" onClick={(e) => e.stopPropagation()}>
                <div className="tt-popover-tabs">
                  <button
                    type="button"
                    className={pickerTab === 'icon' ? 'active' : ''}
                    onClick={() => setPickerTab('icon')}
                  >
                    Ícone
                  </button>
                  <button
                    type="button"
                    className={pickerTab === 'emoji' ? 'active' : ''}
                    onClick={() => setPickerTab('emoji')}
                  >
                    Emoji
                  </button>
                  <button
                    type="button"
                    className={pickerTab === 'text' ? 'active' : ''}
                    onClick={() => setPickerTab('text')}
                  >
                    Texto
                  </button>
                </div>

                {pickerTab === 'icon' && (
                  <div className="tt-preset-grid">
                    {TICKTICK_PRESET_ICONS.map((p) => (
                      <button
                        key={p.label}
                        type="button"
                        className={`tt-icon-badge ${icon === p.icon && color === p.color ? 'selected' : ''}`}
                        style={{ backgroundColor: p.color }}
                        title={p.label}
                        onClick={() => {
                          setIcon(p.icon)
                          setColor(p.color)
                          if (!name.trim()) setName(p.label)
                          setPickerOpen(false)
                        }}
                      >
                        {p.icon}
                      </button>
                    ))}
                  </div>
                )}

                {pickerTab === 'emoji' && (
                  <div className="stack" style={{ gap: 8 }}>
                    <input
                      placeholder="Buscar ou colar qualquer emoji…"
                      value={emojiSearch}
                      onChange={(e) => setEmojiSearch(e.target.value)}
                    />
                    <div className="tt-preset-grid">
                      {EMOJI_LIST.filter((em) => !emojiSearch || em.includes(emojiSearch)).map((em) => (
                        <button
                          key={em}
                          type="button"
                          className={`tt-icon-choice ${icon === em ? 'selected' : ''}`}
                          onClick={() => {
                            setIcon(em)
                            setPickerOpen(false)
                          }}
                        >
                          {em}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {pickerTab === 'text' && (
                  <div className="stack" style={{ gap: 10 }}>
                    <input
                      placeholder="A"
                      maxLength={2}
                      value={textBadge}
                      onChange={(e) => {
                        setTextBadge(e.target.value)
                        if (e.target.value.trim()) setIcon(e.target.value.trim().toUpperCase())
                      }}
                      style={{ textAlign: 'center', fontSize: 16, fontWeight: 700 }}
                    />
                    <div className="color-dots">
                      {TICKTICK_PASTEL_COLORS.map((c) => (
                        <button
                          key={c}
                          type="button"
                          className={`color-swatch lg ${color === c ? 'selected' : ''}`}
                          style={{ background: c }}
                          onClick={() => setColor(c)}
                        />
                      ))}
                      <input
                        type="color"
                        value={color}
                        onChange={(e) => setColor(e.target.value)}
                        title="Cor personalizada"
                        style={{ width: 28, height: 28, padding: 0, border: 0, background: 'transparent' }}
                      />
                    </div>
                    <button type="button" className="primary" onClick={() => setPickerOpen(false)}>
                      OK
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          <input
            autoFocus
            placeholder="Check-in diário (ex.: Tomar banho, Escovar os dentes…)"
            maxLength={64}
            value={name}
            onChange={(e) => setName(e.target.value)}
            style={{ flex: 1 }}
          />
        </div>

        {/* Linha Cor rápida */}
        <div className="tt-form-row">
          <span className="tt-form-label">Cor</span>
          <div className="color-dots">
            {TICKTICK_PASTEL_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                className={`color-swatch lg ${color === c ? 'selected' : ''}`}
                style={{ background: c }}
                onClick={() => setColor(c)}
              />
            ))}
          </div>
        </div>

        {/* Linha Frequência */}
        <div className="tt-form-row">
          <span className="tt-form-label">Frequência</span>
          <select value={target} onChange={(e) => setTarget(Number(e.target.value))} style={{ flex: 1 }}>
            <option value={7}>Diariamente</option>
            {[6, 5, 4, 3, 2, 1].map((n) => (
              <option key={n} value={n}>
                {n} {n === 1 ? 'dia' : 'dias'} por semana
              </option>
            ))}
          </select>
        </div>

        {/* Linha Objetivo (1x/dia, Quantidade atingida ou Valor mínimo + Meta) */}
        <div className="tt-form-row">
          <span className="tt-form-label">Objetivo</span>
          <div className="stack" style={{ flex: 1, minWidth: 0, gap: 6 }}>
            <select
              value={goalMode}
              onChange={(e) => setGoalMode(e.target.value as 'all' | 'quant' | 'min')}
            >
              <option value="all">Uma vez por dia</option>
              <option value="quant">Quantidade atingida (meta exata)</option>
              <option value="min">Alcance um valor mínimo (meta + mínimo)</option>
            </select>

            {(goalMode === 'quant' || goalMode === 'min') && (
              <div className="stack" style={{ gap: 6, minWidth: 0 }}>
                <div className="row tight">
                  <span className="muted small">Meta:</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    className="qty-input"
                    value={dailyGoalStr}
                    onChange={(e) => setDailyGoalStr(e.target.value)}
                    placeholder="4"
                    title="Meta ideal do dia (aceita decimal ou fração, ex.: 2, 1,5, 4)"
                  />
                  <input
                    placeholder="Unidade (Litros, banhos…)"
                    value={unit}
                    onChange={(e) => setUnit(e.target.value)}
                    style={{ flex: 1, minWidth: 0 }}
                  />
                  <span className="muted small">Passo:</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    className="qty-input"
                    value={dailyStepStr}
                    onChange={(e) => setDailyStepStr(e.target.value)}
                    placeholder="0,5"
                    title="Quanto soma a cada clique (aceita 0,5, 0,25, 1/2, 1/4…)"
                  />
                </div>
                {goalMode === 'min' && (
                  <div className="row tight">
                    <span className="muted small">Mínimo para concluir:</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      className="qty-input"
                      value={dailyMinStr}
                      onChange={(e) => setDailyMinStr(e.target.value)}
                      placeholder="1"
                      title="A partir deste valor o dia já conta como concluído nas sequências e estatísticas"
                    />
                    <span className="muted small" style={{ flex: 1 }}>
                      (fecha o dia com {formatQty(parsedMin)} {unit || 'Contagem'}, meta {formatQty(parsedGoal)})
                    </span>
                  </div>
                )}
                <div className="row tight">
                  <span className="muted small">Frações rápidas:</span>
                  {[
                    { label: '1/4 (0,25)', val: 0.25 },
                    { label: '1/2 (0,5)', val: 0.5 },
                    { label: '1', val: 1 },
                    ...(parsedGoal >= 100
                      ? [
                          { label: '250', val: 250 },
                          { label: '500', val: 500 },
                        ]
                      : []),
                  ].map((opt) => (
                    <button
                      key={opt.label}
                      type="button"
                      className={`chip small ${Math.abs(parsedStep - opt.val) < 1e-6 ? 'active' : ''}`}
                      style={{ padding: '2px 8px', fontSize: 11 }}
                      onClick={() => setDailyStepStr(formatQty(opt.val))}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Linha Seção (Manhã, Tarde, Dia, Noite, Outros) */}
        <div className="tt-form-row">
          <span className="tt-form-label">Seção</span>
          <select value={period} onChange={(e) => setPeriod(e.target.value as HabitPeriod)} style={{ flex: 1 }}>
            <option value="morning">Manhã</option>
            <option value="afternoon">Tarde</option>
            <option value="day">Dia</option>
            <option value="night">Noite</option>
            <option value="other">Outros</option>
          </select>
        </div>

        {/* Linha Data de início */}
        <div className="tt-form-row">
          <span className="tt-form-label">Data de início</span>
          <input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            style={{ flex: 1, colorScheme: 'dark' }}
            title="Dia de início / criação do hábito"
          />
        </div>

        {/* Linha Dias de meta */}
        <div className="tt-form-row">
          <span className="tt-form-label">Dias de meta</span>
          <select value={targetDays} onChange={(e) => setTargetDays(Number(e.target.value))} style={{ flex: 1 }}>
            {TARGET_DAYS_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>

        {/* Linha Lembrete (horários estilo TickTick) */}
        <div className="tt-form-row">
          <span className="tt-form-label">Lembrete</span>
          <div className="row tight" style={{ flex: 1, flexWrap: 'wrap' }}>
            {reminders.map((t) => (
              <span key={t} className="chip" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                🔔 {t}
                <button
                  type="button"
                  className="icon-btn ghost"
                  style={{ padding: '0 2px', fontSize: 11 }}
                  title="Remover lembrete"
                  onClick={() => removeReminder(t)}
                >
                  ✕
                </button>
              </span>
            ))}
            <input
              type="time"
              value={newReminderTime}
              onChange={(e) => setNewReminderTime(e.target.value)}
              style={{ width: 92 }}
              title="Horário do lembrete"
            />
            <button
              type="button"
              className="chip"
              onClick={addReminder}
              title="Adicionar horário de lembrete"
            >
              ＋
            </button>
          </div>
        </div>

        {/* Linha Tópico */}
        <div className="tt-form-row">
          <span className="tt-form-label">Tópico</span>
          <div style={{ flex: 1 }}>
            <TopicSelect value={topicId} onChange={handleTopicChange} />
          </div>
        </div>

        <label className="check-row small muted" style={{ borderTop: '1px solid var(--border)', paddingTop: 10 }}>
          <input
            type="checkbox"
            checked={recordEnable}
            onChange={(e) => setRecordEnable(e.target.checked)}
          />
          <span>Auto exibição automática do registro de hábito.</span>
        </label>

        <div className="row between" style={{ marginTop: 4 }}>
          <button type="button" className="ghost" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="primary" disabled={!name.trim()}>
            Salvar
          </button>
        </div>
      </form>
    </div>,
    document.body,
  )
}
