import { useEffect, useState, type ReactNode } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, type Bullet } from '../db/db'
import { addDays, dateLong, formatMinutes, openNoteByTitle, timeLabel, uid, useToday } from '../lib/date'
import { formatQty, isHabitDayDone, migrateBullet, roundQty, toggleHabit } from '../lib/actions'
import { useFocus } from '../focus/FocusContext'
import { TopicTag, useTopics } from '../components/topics'
import { GoogleLogo } from '../google/GoogleDialog'
import { inTopic, useTopicFilter } from '../topics/context'
import { IconPlay } from './YouTubeIcons'

function greeting(): string {
  const h = new Date().getHours()
  if (h < 12) return 'Bom dia'
  if (h < 18) return 'Boa tarde'
  return 'Boa noite'
}

function toMin(hhmm?: string): number | null {
  if (!hhmm) return null
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm)
  if (!m) return null
  return Number(m[1]) * 60 + Number(m[2])
}

function formatCountdown(diffMin: number): string {
  if (diffMin <= 0) return 'agora'
  if (diffMin < 60) return `em ${diffMin} min`
  const h = Math.floor(diffMin / 60)
  const m = diffMin % 60
  return m > 0 ? `em ${h}h ${m}m` : `em ${h}h`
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

export default function TodayWindow() {
  const today = useToday()
  const focus = useFocus()
  const { elapsed, state } = focus
  const filter = useTopicFilter().topicId
  const { byId } = useTopics()

  const [quickTask, setQuickTask] = useState('')
  const [onlyPending, setOnlyPending] = useState(false)
  const [focusToast, setFocusToast] = useState<string | null>(null)
  const [nowMin, setNowMin] = useState(() => {
    const n = new Date()
    return n.getHours() * 60 + n.getMinutes()
  })

  useEffect(() => {
    const t = window.setInterval(() => {
      const n = new Date()
      setNowMin(n.getHours() * 60 + n.getMinutes())
    }, 60_000)
    return () => window.clearInterval(t)
  }, [])

  const data = useLiveQuery(async () => {
    const [habits, logs, bullets, overdueBullets, sessions, reflection] = await Promise.all([
      db.habits.toArray(),
      db.habitLogs.where('date').equals(today).toArray(),
      db.bullets.where('date').equals(today).toArray(),
      db.bullets.where('date').below(today).toArray(),
      db.focusSessions.where('date').equals(today).toArray(),
      db.dailyReflections.get(today),
    ])

    const logByHabit = new Map(logs.map((l) => [l.habitId, l]))
    const activeHabits = habits.filter((h) => !h.archived && inTopic(h.topicId, filter))
    const todayTasks = bullets
      .filter((b) => b.type === 'task' && inTopic(b.topicId, filter))
      .sort((a, b) => {
        const pa = a.signifier === 'priority' && a.status === 'open' ? 0 : 1
        const pb = b.signifier === 'priority' && b.status === 'open' ? 0 : 1
        return pa - pb || a.createdAt - b.createdAt
      })
    const events = bullets
      .filter((b) => b.type === 'event' && inTopic(b.topicId, filter))
      .sort((a, b) => (a.time ?? '').localeCompare(b.time ?? ''))
    const overdue = overdueBullets.filter(
      (b) => b.type === 'task' && b.status === 'open' && inTopic(b.topicId, filter),
    )
    const focusSec = sessions.filter((s) => inTopic(s.topicId, filter)).reduce((a, s) => a + s.durationSec, 0)

    return { habits: activeHabits, logByHabit, tasks: todayTasks, events, overdue, focusSec, reflection }
  }, [today, filter])

  const [intentionDraft, setIntentionDraft] = useState('')
  const [loadedIntention, setLoadedIntention] = useState<string | undefined>(undefined)
  if (data && data.reflection?.morning !== loadedIntention) {
    setLoadedIntention(data.reflection?.morning)
    setIntentionDraft(data.reflection?.morning ?? '')
  }

  if (!data) return null

  const live = state.status !== 'idle' && state.mode !== 'break' && inTopic(state.topicId || undefined, filter) ? elapsed : 0
  const totalFocusSec = data.focusSec + live
  const focusGoalSec = Math.max(1, state.dailyGoalMin) * 60

  const habitRows = data.habits.map((h) => {
    const log = data.logByHabit.get(h.id)
    const goal = Math.max(0.01, roundQty(h.dailyGoal ?? 1))
    const val = log ? roundQty(log.value ?? goal) : 0
    const done = isHabitDayDone(h, val)
    return { habit: h, val, goal, done }
  })

  const habitsDone = habitRows.filter((r) => r.done).length
  const tasksDone = data.tasks.filter((t) => t.status === 'done').length
  const openTasks = data.tasks.filter((t) => t.status === 'open')
  const visibleHabits = onlyPending ? habitRows.filter((r) => !r.done) : habitRows

  // Progresso unificado do dia (média dos pilares ativos: hábitos, tarefas, meta de foco)
  const pillars: number[] = []
  if (habitRows.length > 0) pillars.push(habitsDone / habitRows.length)
  if (data.tasks.length > 0) pillars.push(tasksDone / data.tasks.length)
  pillars.push(Math.min(1, totalFocusSec / focusGoalSec))
  const dayPct = Math.round((pillars.reduce((a, b) => a + b, 0) / pillars.length) * 100)

  // Próximo compromisso (ou acontecendo agora)
  let spotlight: { event: Bullet; liveNow: boolean; diffMin: number } | null = null
  for (const ev of data.events) {
    const startM = toMin(ev.time)
    if (startM === null) continue
    const endM = toMin(ev.endTime) ?? startM + 60
    if (nowMin >= startM && nowMin < endM) {
      spotlight = { event: ev, liveNow: true, diffMin: 0 }
      break
    }
    if (startM > nowMin) {
      spotlight = { event: ev, liveNow: false, diffMin: startM - nowMin }
      break
    }
  }

  async function saveIntention() {
    const cur = await db.dailyReflections.get(today)
    await db.dailyReflections.put({
      id: today,
      morning: intentionDraft.trim() || undefined,
      evening: cur?.evening,
      mood: cur?.mood,
      updatedAt: new Date().getTime(),
    })
  }

  async function addQuickTask(e: React.FormEvent) {
    e.preventDefault()
    if (!quickTask.trim()) return
    await db.bullets.add({
      id: uid(),
      date: today,
      type: 'task',
      status: 'open',
      text: quickTask.trim(),
      topicId: filter || undefined,
      createdAt: new Date().getTime(),
    })
    setQuickTask('')
  }

  async function pullOverdue() {
    for (const b of data?.overdue ?? []) await migrateBullet(b, today)
  }

  function sendToFocus(t: Bullet) {
    const wasIdle = focus.state.status === 'idle'
    focus.update({
      taskId: t.id,
      label: t.text,
      topicId: t.topicId ?? focus.state.topicId,
      mode: focus.state.mode === 'break' ? 'pomodoro' : focus.state.mode,
    })
    if (wasIdle) {
      if ('Notification' in window && Notification.permission === 'default') void Notification.requestPermission()
      focus.start()
    }
    setFocusToast(wasIdle ? `Foco iniciado: "${t.text.slice(0, 26)}"` : `"${t.text.slice(0, 28)}" no Foco`)
    window.setTimeout(() => setFocusToast(null), 2000)
  }

  return (
    <div className="today-win">
      {/* Cabeçalho Cockpit: Saudação + data + filtro Só pendentes */}
      <div className="row between" style={{ gap: 6 }}>
        <div style={{ minWidth: 0 }}>
          <div className="today-greet">{greeting()}</div>
          <div className="muted small cap">{dateLong(today)}</div>
        </div>
        <button
          type="button"
          className={`chip yt-cat-pill ${onlyPending ? 'active' : ''}`}
          onClick={() => setOnlyPending((v) => !v)}
          title="Esconder itens já concluídos para focar só no que falta"
        >
          {onlyPending ? 'Só pendentes' : 'Ver tudo'}
        </button>
      </div>

      {/* Barra única de progresso do dia + 3 métricas compactas */}
      <div className="today-progress-card">
        <div className="row between small">
          <span className="muted">Progresso do dia</span>
          <strong style={{ color: dayPct >= 100 ? 'var(--ok)' : 'var(--text)', fontVariantNumeric: 'tabular-nums' }}>
            {dayPct}%
          </strong>
        </div>
        <div className="focus-goal-track">
          <div className={`focus-goal-fill ${dayPct >= 100 ? 'done' : ''}`} style={{ width: `${dayPct}%` }} />
        </div>
        <div className="today-pills">
          <span>
            ⏱ <strong>{formatMinutes(totalFocusSec)}</strong>
            <small className="muted"> / {formatMinutes(focusGoalSec)}</small>
          </span>
          <span>
            ✔ <strong>{habitsDone}/{habitRows.length}</strong>
            <small className="muted"> hábitos</small>
          </span>
          <span>
            • <strong>{tasksDone}/{data.tasks.length}</strong>
            <small className="muted"> tarefas</small>
          </span>
        </div>
      </div>

      {/* Intenção do dia (sincronizada com a Reflexão do Diário) */}
      <input
        className="today-intention"
        placeholder="☀ Intenção principal de hoje…"
        value={intentionDraft}
        onChange={(e) => setIntentionDraft(e.target.value)}
        onBlur={() => void saveIntention()}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur()
        }}
      />

      {focusToast && <div className="journal-toast">⏱ {focusToast}</div>}

      {/* Destaque do próximo compromisso (Cron / Notion Calendar) */}
      {spotlight && (
        <div className={`today-spotlight ${spotlight.liveNow ? 'live' : ''}`}>
          <span className="today-spot-badge">
            {spotlight.liveNow ? '● Agora' : formatCountdown(spotlight.diffMin)}
          </span>
          <strong className="yt-title" style={{ flex: 1 }}>
            {renderWikiText(spotlight.event.text)}
          </strong>
          <span className="time">{timeLabel(spotlight.event)}</span>
        </div>
      )}

      {/* Atrasadas de dias anteriores (ritual rápido de 1 clique) */}
      {data.overdue.length > 0 && (
        <div className="banner">
          <span>{data.overdue.length} atrasada(s) de dias anteriores</span>
          <button type="button" onClick={() => void pullOverdue()}>
            Puxar p/ hoje
          </button>
        </div>
      )}

      {/* Tarefas de hoje (Prioridades ★ no topo + ▶ Focar) */}
      <section className="today-sec">
        <div className="row between">
          <h4>Tarefas ({openTasks.length} abertas)</h4>
        </div>
        {openTasks.length > 0 ? (
          <ul className="plain today-list">
            {openTasks.map((t) => (
              <li key={t.id} className={`today-task-row ${t.signifier === 'priority' ? 'prio' : ''}`}>
                <input
                  type="checkbox"
                  checked={false}
                  title="Concluir tarefa"
                  onChange={() => void db.bullets.update(t.id, { status: 'done' })}
                />
                {t.signifier === 'priority' && <span className="bullet-sig priority">★</span>}
                <span className="yt-title" style={{ flex: 1 }}>
                  {renderWikiText(t.text)}
                </span>
                <TopicTag topic={t.topicId ? byId.get(t.topicId) : undefined} />
                <span className="today-row-actions">
                  <button
                    type="button"
                    className="icon-btn ghost"
                    title="Enviar para Foco"
                    onClick={() => sendToFocus(t)}
                  >
                    <IconPlay size={11} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn ghost"
                    title="Migrar para amanhã"
                    onClick={() => void migrateBullet(t, addDays(today, 1))}
                  >
                    &gt;
                  </button>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted small" style={{ margin: '2px 0' }}>
            Todas as tarefas de hoje estão concluídas!
          </p>
        )}
        <form className="row" style={{ marginTop: 4 }} onSubmit={addQuickTask}>
          <input
            placeholder="+ Tarefa rápida para hoje…"
            value={quickTask}
            onChange={(e) => setQuickTask(e.target.value)}
            style={{ fontSize: 12, padding: '5px 8px' }}
          />
        </form>
      </section>

      {/* Hábitos de hoje com progresso real (frações/meta) em pílulas rápidas */}
      {habitRows.length > 0 && (
        <section className="today-sec">
          <h4>Hábitos ({habitsDone}/{habitRows.length})</h4>
          {visibleHabits.length > 0 ? (
            <div className="today-habits-grid">
              {visibleHabits.map(({ habit: h, val, goal, done }) => (
                <button
                  key={h.id}
                  type="button"
                  className={`today-habit-pill ${done ? 'done' : ''}`}
                  onClick={() => void toggleHabit(h.id, today, h)}
                  title={`Clique para registrar "${h.name}"`}
                >
                  <span className="dot" style={{ background: h.color }} />
                  <span className="yt-title" style={{ flex: 1, textAlign: 'left' }}>
                    {h.name}
                  </span>
                  <span className="today-habit-val">
                    {done ? '✓' : goal > 1 || val > 0 ? `${formatQty(val)}/${formatQty(goal)}` : '○'}
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <p className="muted small" style={{ margin: '2px 0' }}>
              Todos os hábitos de hoje concluídos!
            </p>
          )}
        </section>
      )}

      {/* Agenda de hoje */}
      {data.events.length > 0 && (
        <section className="today-sec">
          <h4>Agenda ({data.events.length})</h4>
          <ul className="plain agenda">
            {data.events.map((e) => (
              <li key={e.id} className="row tight">
                <span className="time">{timeLabel(e) || 'dia todo'}</span>
                <span className="yt-title" style={{ flex: 1 }}>
                  {renderWikiText(e.text)}
                </span>
                {e.gcalId && (
                  <span className="gcal-logo" title="Sincronizado com o Google Agenda">
                    <GoogleLogo size={12} />
                  </span>
                )}
                <TopicTag topic={e.topicId ? byId.get(e.topicId) : undefined} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
