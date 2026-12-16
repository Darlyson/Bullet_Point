import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import {
  db,
  type Bullet,
  type BulletSignifier,
  type BulletStatus,
  type BulletType,
  type DailyMood,
} from '../db/db'
import {
  addDays,
  dateLong,
  onSelectJournalDate,
  openNoteByTitle,
  selectCalendarDate,
  timeLabel,
  uid,
  useToday,
} from '../lib/date'
import { migrateBullet, undoMigrateBullet } from '../lib/actions'
import { useFocus } from '../focus/FocusContext'
import { TopicSelect, TopicTag, useTopics } from '../components/topics'
import { GoogleLogo } from '../google/GoogleDialog'
import { inTopic, useTopicFilter } from '../topics/context'
import { IconClose, IconPlay } from './YouTubeIcons'
import type { WindowProps } from './types'

type FilterMode = 'all' | 'open' | 'task' | 'event' | 'note'

const MOODS: { id: DailyMood; emoji: string; label: string }[] = [
  { id: 'great', emoji: '😄', label: 'Ótimo' },
  { id: 'good', emoji: '🙂', label: 'Bem' },
  { id: 'ok', emoji: '😐', label: 'Neutro' },
  { id: 'low', emoji: '😫', label: 'Cansado' },
]

/** Símbolos clássicos do bullet journal (inclui < para agendado em data futura) */
function symbol(b: Bullet) {
  if (b.type === 'event') return '○'
  if (b.type === 'note') return '–'
  switch (b.status) {
    case 'done':
      return '×'
    case 'migrated':
      return b.scheduledTo && b.scheduledTo !== addDays(b.date, 1) ? '<' : '>'
    case 'cancelled':
      return '•'
    default:
      return '•'
  }
}

/** Eventos primeiro (por horário), depois prioridades abertas (★), depois o restante por ordem de criação. */
function order(b: Bullet) {
  if (b.type === 'event') return `0 ${b.time ?? ''}`
  if (b.signifier === 'priority' && b.status === 'open') {
    return `1 ${String(b.createdAt).padStart(15, '0')}`
  }
  return `2 ${String(b.createdAt).padStart(15, '0')}`
}

const NEXT_STATUS: Record<BulletStatus, BulletStatus> = {
  open: 'done',
  done: 'cancelled',
  cancelled: 'open',
  migrated: 'migrated',
}

const NEXT_SIGNIFIER: Record<string, BulletSignifier | undefined> = {
  none: 'priority',
  priority: 'idea',
  idea: undefined,
}

/** Rapid Logging por prefixo: `- ` nota, `o [HH:MM[-HH:MM]] ` evento, `* ` prioridade, `! ` ideia */
function parseRapidInput(
  raw: string,
  fallbackType: BulletType,
): {
  type: BulletType
  text: string
  signifier?: BulletSignifier
  time?: string
  endTime?: string
  detected?: string
} {
  let s = raw.trim()
  let type: BulletType = fallbackType
  let signifier: BulletSignifier | undefined
  let time: string | undefined
  let endTime: string | undefined
  const tags: string[] = []

  if (s.startsWith('* ')) {
    signifier = 'priority'
    s = s.slice(2).trimStart()
    tags.push('★ Prioridade')
  } else if (s.startsWith('! ')) {
    signifier = 'idea'
    s = s.slice(2).trimStart()
    tags.push('! Ideia')
  }

  if (s.startsWith('- ')) {
    type = 'note'
    s = s.slice(2).trimStart()
    tags.push('– Nota')
  } else if (/^[oO]\s+/.test(s)) {
    type = 'event'
    s = s.replace(/^[oO]\s+/, '')
    const tm = /^(\d{1,2}:\d{2})(?:\s*[-–]\s*(\d{1,2}:\d{2}))?\s+/.exec(s)
    if (tm) {
      time = tm[1].padStart(5, '0')
      if (tm[2]) endTime = tm[2].padStart(5, '0')
      s = s.slice(tm[0].length)
      tags.push(`○ Evento ${time}${endTime ? `–${endTime}` : ''}`)
    } else {
      tags.push('○ Evento')
    }
  }

  return { type, text: s, signifier, time, endTime, detected: tags.join(' · ') || undefined }
}

function shortBrDate(iso: string): string {
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}`
}

/** Renderiza texto do bullet transformando [[Nome da Nota]] em link clicável para a janela Notas. */
function renderBulletText(text: string): ReactNode {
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

export default function JournalWindow({ win, setConfig }: WindowProps) {
  const today = useToday()
  const date = (win.config?.date as string) ?? today
  const setDate = (d: string) => {
    const nextIso = d || today
    setConfig({ date: nextIso === today ? undefined : nextIso })
    selectCalendarDate(nextIso)
  }
  const { byId } = useTopics()
  const focus = useFocus()

  const [text, setText] = useState('')
  const [type, setType] = useState<BulletType>('task')
  const filter = useTopicFilter().topicId
  const [topicId, setTopicId] = useState<string>()
  const newTopicId = topicId ?? filter
  const [time, setTime] = useState('')
  const [endTime, setEndTime] = useState('')
  const [editing, setEditing] = useState<string | null>(null)

  // Novos estados do módulo BuJo
  const [viewFilter, setViewFilter] = useState<FilterMode>('all')
  const [showReflection, setShowReflection] = useState(false)
  const [showReview, setShowReview] = useState(false)
  const [showSearch, setShowSearch] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [expandedSubs, setExpandedSubs] = useState<Record<string, boolean>>({})
  const [subDrafts, setSubDrafts] = useState<Record<string, string>>({})
  const [schedulingId, setSchedulingId] = useState<string | null>(null)
  const [scheduleDate, setScheduleDate] = useState(() => addDays(date, 2))
  const [focusToast, setFocusToast] = useState<string | null>(null)
  const [undoMigration, setUndoMigration] = useState<{ bullet: Bullet; toDate: string } | null>(null)
  const dateInputRef = useRef<HTMLInputElement>(null)

  // Quando o usuário clica num dia na janela de Calendário, o Diário acompanha.
  useEffect(() => {
    return onSelectJournalDate((iso) => {
      setConfig({ date: iso === today ? undefined : iso })
    })
  }, [setConfig, today])

  const bullets = useLiveQuery(
    async () =>
      (await db.bullets.where('date').equals(date).toArray())
        .filter((b) => inTopic(b.topicId, filter))
        .sort((a, b) => order(a).localeCompare(order(b))),
    [date, filter],
  )
  const overdue = useLiveQuery(
    async () =>
      (await db.bullets.where('date').below(date).toArray()).filter(
        (b) => b.type === 'task' && b.status === 'open' && inTopic(b.topicId, filter),
      ),
    [date, filter],
  )
  const reflection = useLiveQuery(() => db.dailyReflections.get(date), [date])

  const searchResults = useLiveQuery(async () => {
    const q = searchQuery.trim().toLowerCase()
    if (!showSearch || !q) return []
    const all = await db.bullets.toArray()
    return all
      .filter(
        (b) =>
          inTopic(b.topicId, filter) &&
          (b.text.toLowerCase().includes(q) ||
            (b.subtasks ?? []).some((st) => st.text.toLowerCase().includes(q))),
      )
      .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt)
      .slice(0, 25)
  }, [showSearch, searchQuery, filter])

  const [morningDraft, setMorningDraft] = useState('')
  const [eveningDraft, setEveningDraft] = useState('')

  useEffect(() => {
    setMorningDraft(reflection?.morning ?? '')
    setEveningDraft(reflection?.evening ?? '')
  }, [date, reflection?.morning, reflection?.evening])

  async function saveReflectionPatch(patch: { morning?: string; evening?: string; mood?: DailyMood }) {
    const cur = await db.dailyReflections.get(date)
    await db.dailyReflections.put({
      id: date,
      morning: patch.morning !== undefined ? patch.morning : cur?.morning,
      evening: patch.evening !== undefined ? patch.evening : cur?.evening,
      mood: patch.mood !== undefined ? patch.mood : cur?.mood,
      updatedAt: Date.now(),
    })
  }

  const parsedPreview = parseRapidInput(text, type)

  async function add(e: React.FormEvent) {
    e.preventDefault()
    const parsed = parseRapidInput(text, type)
    if (!parsed.text.trim()) return
    const finalTime = parsed.time || (parsed.type === 'event' ? time : '')
    const finalEnd = parsed.endTime || (parsed.type === 'event' ? endTime : '')

    await db.bullets.add({
      id: uid(),
      date,
      type: parsed.type,
      status: 'open',
      text: parsed.text.trim(),
      signifier: parsed.signifier,
      topicId: newTopicId || undefined,
      createdAt: Date.now(),
      ...(parsed.type === 'event' && finalTime
        ? { time: finalTime, endTime: finalEnd && finalEnd > finalTime ? finalEnd : undefined }
        : {}),
    })
    setText('')
    setTime('')
    setEndTime('')
  }

  async function bringOverdue() {
    for (const b of overdue ?? []) await migrateBullet(b, date)
  }

  async function toggleSignifier(b: Bullet) {
    const next = NEXT_SIGNIFIER[b.signifier ?? 'none']
    await db.bullets.update(b.id, { signifier: next })
  }

  async function addSubtask(b: Bullet) {
    const draft = (subDrafts[b.id] ?? '').trim()
    if (!draft) return
    const next = [...(b.subtasks ?? []), { id: uid(), text: draft, done: false }]
    await db.bullets.update(b.id, { subtasks: next })
    setSubDrafts((d) => ({ ...d, [b.id]: '' }))
  }

  async function toggleSubtask(b: Bullet, subId: string) {
    const next = (b.subtasks ?? []).map((st) => (st.id === subId ? { ...st, done: !st.done } : st))
    await db.bullets.update(b.id, { subtasks: next })
  }

  async function removeSubtask(b: Bullet, subId: string) {
    const next = (b.subtasks ?? []).filter((st) => st.id !== subId)
    await db.bullets.update(b.id, { subtasks: next.length > 0 ? next : undefined })
  }

  /** Promove uma subtarefa para tarefa principal do mesmo dia (deixa de ser sub). */
  async function promoteSubtask(b: Bullet, subId: string) {
    const sub = (b.subtasks ?? []).find((st) => st.id === subId)
    if (!sub) return
    const remaining = (b.subtasks ?? []).filter((st) => st.id !== subId)
    await db.transaction('rw', db.bullets, async () => {
      await db.bullets.update(b.id, { subtasks: remaining.length > 0 ? remaining : undefined })
      await db.bullets.add({
        id: uid(),
        date: b.date,
        type: 'task',
        status: sub.done ? 'done' : 'open',
        text: sub.text,
        topicId: b.topicId,
        createdAt: Date.now(),
      })
    })
  }

  /** Torna uma tarefa da lista subtarefa da tarefa logo acima (↘). */
  async function demoteToSubtask(b: Bullet, parent: Bullet) {
    const extraSubs = (b.subtasks ?? []).map((st) => ({ ...st, id: uid() }))
    const nextSubs = [
      ...(parent.subtasks ?? []),
      { id: uid(), text: b.text, done: b.status === 'done' },
      ...extraSubs,
    ]
    await db.transaction('rw', db.bullets, async () => {
      await db.bullets.update(parent.id, { subtasks: nextSubs })
      await db.bullets.delete(b.id)
    })
    setExpandedSubs((e) => ({ ...e, [parent.id]: true }))
  }

  async function handleMigrate(b: Bullet, toDate: string) {
    const copyId = await migrateBullet(b, toDate)
    const updated: Bullet = { ...b, status: 'migrated', scheduledTo: toDate, migratedToId: copyId }
    setUndoMigration({ bullet: updated, toDate })
  }

  async function handleUndoMigrate(b: Bullet) {
    await undoMigrateBullet(b)
    setUndoMigration((cur) => (cur?.bullet.id === b.id ? null : cur))
  }

  function sendToFocus(b: Bullet) {
    const wasIdle = focus.state.status === 'idle'
    focus.update({
      taskId: b.id,
      label: b.text,
      topicId: b.topicId ?? focus.state.topicId,
      mode: focus.state.mode === 'break' ? 'pomodoro' : focus.state.mode,
    })
    if (wasIdle) {
      if ('Notification' in window && Notification.permission === 'default') void Notification.requestPermission()
      focus.start()
    }
    setFocusToast(wasIdle ? `Foco iniciado: "${b.text.slice(0, 28)}"` : `"${b.text.slice(0, 28)}" enviado para Foco`)
    window.setTimeout(() => setFocusToast(null), 2200)
  }

  const allBullets = bullets ?? []
  const openTasks = allBullets.filter((b) => b.type === 'task' && b.status === 'open')
  const doneTasks = allBullets.filter((b) => b.type === 'task' && b.status === 'done')
  const totalTasks = openTasks.length + doneTasks.length

  const visibleBullets = allBullets.filter((b) => {
    if (viewFilter === 'open') return b.type === 'task' && b.status === 'open'
    if (viewFilter === 'task') return b.type === 'task'
    if (viewFilter === 'event') return b.type === 'event'
    if (viewFilter === 'note') return b.type === 'note'
    return true
  })

  const activeMood = MOODS.find((m) => m.id === reflection?.mood)
  const hasReflection = Boolean(reflection?.morning?.trim() || reflection?.evening?.trim() || reflection?.mood)

  return (
    <div className="journal-win">
      {/* Topo minimalista sempre em 1 linha: data + calendário à esquerda, 3 ícones SVG alinhados à direita */}
      <div className="journal-header">
        <div className="journal-date-nav">
          <button type="button" className="yt-mini-icon" onClick={() => setDate(addDays(date, -1))} title="Dia anterior">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polyline points="15 18 9 12 15 6" />
            </svg>
          </button>
          <button
            type="button"
            className="ghost cap journal-date-label"
            onClick={() => setDate(today)}
            title={`${dateLong(date)} — clique para voltar para hoje`}
          >
            {dateLong(date)}
          </button>
          <button
            type="button"
            className="yt-mini-icon journal-cal-btn"
            title="Escolher outra data"
            onClick={() => {
              const el = dateInputRef.current
              if (!el) return
              if ('showPicker' in el && typeof el.showPicker === 'function') {
                el.showPicker()
              } else {
                el.click()
              }
            }}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="3" y="4" width="18" height="18" rx="2" />
              <line x1="16" y1="2" x2="16" y2="6" />
              <line x1="8" y1="2" x2="8" y2="6" />
              <line x1="3" y1="10" x2="21" y2="10" />
            </svg>
            <input
              ref={dateInputRef}
              type="date"
              className="journal-hidden-date"
              value={date}
              onChange={(e) => e.target.value && setDate(e.target.value)}
              tabIndex={-1}
              aria-hidden="true"
            />
          </button>
          {date !== today && (
            <button type="button" className="chip yt-cat-pill" onClick={() => setDate(today)} title="Ir para hoje" style={{ flexShrink: 0 }}>
              Hoje
            </button>
          )}
          <button type="button" className="yt-mini-icon" onClick={() => setDate(addDays(date, 1))} title="Próximo dia">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polyline points="9 18 15 12 9 6" />
            </svg>
          </button>
        </div>

        <div className="journal-head-actions">
          <button
            type="button"
            className={`yt-mini-icon ${showSearch ? 'active' : ''}`}
            onClick={() => {
              setShowSearch((v) => !v)
              setShowReflection(false)
              setShowReview(false)
            }}
            title="Buscar em qualquer data"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="11" cy="11" r="7" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
          </button>
          <button
            type="button"
            className={`yt-mini-icon ${showReflection || hasReflection ? 'active' : ''}`}
            onClick={() => {
              setShowReflection((v) => !v)
              setShowReview(false)
              setShowSearch(false)
            }}
            title="Reflexão AM/PM e humor do dia"
          >
            {activeMood ? (
              <span style={{ fontSize: 13 }}>{activeMood.emoji}</span>
            ) : (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
              </svg>
            )}
          </button>
          <button
            type="button"
            className={`yt-mini-icon journal-review-btn ${showReview ? 'active' : ''}`}
            onClick={() => {
              setShowReview((v) => !v)
              setShowReflection(false)
              setShowSearch(false)
            }}
            title={`Revisão noturna (${openTasks.length} abertas)`}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
            </svg>
            {openTasks.length > 0 && <span className="journal-review-badge">{openTasks.length}</span>}
          </button>
        </div>
      </div>

      {/* Painel de Busca em qualquer data do Diário */}
      {showSearch && (
        <div className="journal-card">
          <div className="row tight">
            <input
              autoFocus
              placeholder="Buscar em todos os dias do Diário…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setShowSearch(false)
              }}
            />
            <button type="button" className="yt-mini-icon" onClick={() => setShowSearch(false)} title="Fechar busca">
              <IconClose size={13} />
            </button>
          </div>
          {searchQuery.trim() && (
            searchResults && searchResults.length > 0 ? (
              <ul className="plain journal-review-list" style={{ maxHeight: 190, overflowY: 'auto' }}>
                {searchResults.map((hit) => (
                  <li key={hit.id}>
                    <button
                      type="button"
                      className="yt-upnext-btn"
                      onClick={() => {
                        setDate(hit.date)
                        setShowSearch(false)
                      }}
                      title={`Abrir dia ${shortBrDate(hit.date)}`}
                    >
                      <span className="row tight" style={{ minWidth: 0, flex: 1 }}>
                        <span className="journal-sched-tag">{shortBrDate(hit.date)}</span>
                        <span style={{ opacity: 0.7 }}>{symbol(hit)}</span>
                        <span className="yt-title">{hit.text}</span>
                      </span>
                      <TopicTag topic={hit.topicId ? byId.get(hit.topicId) : undefined} />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted small" style={{ margin: '2px 0' }}>
                Nenhum resultado encontrado para "{searchQuery.trim()}".
              </p>
            )
          )}
        </div>
      )}

      {/* Aviso rápido quando uma tarefa é enviada para o Foco */}
      {focusToast && <div className="journal-toast">⏱ {focusToast}</div>}

      {/* Aviso rápido com Desfazer após migrar/agendar (evita misclick) */}
      {undoMigration && (
        <div className="journal-toast row between">
          <span>
            Tarefa movida para <strong>{shortBrDate(undoMigration.toDate)}</strong>.
          </span>
          <div className="row tight">
            <button
              type="button"
              className="chip yt-cat-pill active"
              onClick={() => void handleUndoMigrate(undoMigration.bullet)}
            >
              ↩ Desfazer
            </button>
            <button type="button" className="yt-mini-icon" onClick={() => setUndoMigration(null)} title="Fechar">
              <IconClose size={12} />
            </button>
          </div>
        </div>
      )}

      {/* Card de Reflexão AM/PM + Humor do dia */}
      {showReflection && (
        <div className="journal-card">
          <div className="row between">
            <strong className="small">Reflexão do dia</strong>
            <button type="button" className="yt-mini-icon" onClick={() => setShowReflection(false)} title="Fechar">
              <IconClose size={13} />
            </button>
          </div>
          <div className="row tight" style={{ flexWrap: 'wrap' }}>
            <span className="small muted">Humor:</span>
            {MOODS.map((m) => (
              <button
                key={m.id}
                type="button"
                className={`chip yt-cat-pill ${reflection?.mood === m.id ? 'active' : ''}`}
                onClick={() => void saveReflectionPatch({ mood: m.id })}
              >
                {m.emoji} {m.label}
              </button>
            ))}
          </div>
          <label className="journal-refl-field">
            <span className="small muted">☀ Intenção da manhã</span>
            <input
              placeholder="Qual é o foco principal de hoje?"
              value={morningDraft}
              onChange={(e) => setMorningDraft(e.target.value)}
              onBlur={() => void saveReflectionPatch({ morning: morningDraft })}
            />
          </label>
          <label className="journal-refl-field">
            <span className="small muted">🌙 O que funcionou / gratidão</span>
            <input
              placeholder="Uma conquista ou aprendizado do dia…"
              value={eveningDraft}
              onChange={(e) => setEveningDraft(e.target.value)}
              onBlur={() => void saveReflectionPatch({ evening: eveningDraft })}
            />
          </label>
        </div>
      )}

      {/* Modo Revisão Noturna (BuJo clássico + Sunsama) */}
      {showReview && (
        <div className="journal-card">
          <div className="row between">
            <strong className="small">
              🌙 Revisão do dia ({openTasks.length} {openTasks.length === 1 ? 'tarefa aberta' : 'tarefas abertas'})
            </strong>
            <button type="button" className="yt-mini-icon" onClick={() => setShowReview(false)} title="Fechar">
              <IconClose size={13} />
            </button>
          </div>
          {openTasks.length === 0 ? (
            <p className="muted small" style={{ margin: '2px 0' }}>
              Tudo resolvido neste dia! Nenhuma tarefa aberta pendente.
            </p>
          ) : (
            <ul className="plain journal-review-list">
              {openTasks.map((b) => (
                <li key={b.id}>
                  <span className="yt-title" style={{ flex: 1 }}>
                    {b.signifier === 'priority' ? '★ ' : ''}
                    {b.text}
                  </span>
                  <div className="row tight">
                    <button
                      type="button"
                      className="chip yt-cat-pill"
                      title="Marcar como concluída"
                      onClick={() => void db.bullets.update(b.id, { status: 'done' })}
                    >
                      × Concluir
                    </button>
                    <button
                      type="button"
                      className="chip yt-cat-pill"
                      title="Migrar para amanhã"
                      onClick={() => void handleMigrate(b, addDays(date, 1))}
                    >
                      &gt; Amanhã
                    </button>
                    <button
                      type="button"
                      className="chip yt-cat-pill"
                      title="Agendar para outra data"
                      onClick={() => {
                        setSchedulingId(b.id)
                        setScheduleDate(addDays(date, 2))
                        setShowReview(false)
                      }}
                    >
                      &lt; Agendar
                    </button>
                    <button
                      type="button"
                      className="icon-btn ghost"
                      title="Cancelar tarefa"
                      onClick={() => void db.bullets.update(b.id, { status: 'cancelled' })}
                    >
                      ✕
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Banner de tarefas atrasadas de dias anteriores */}
      {overdue && overdue.length > 0 && (
        <div className="banner">
          {overdue.length} tarefa(s) aberta(s) de dias anteriores.
          <button onClick={bringOverdue}>Migrar para este dia</button>
        </div>
      )}

      {/* Filtros minimalistas com sublinhado */}
      <div className="journal-filters-bar">
        <div className="journal-filters" role="tablist">
          {(
            [
              { id: 'all', label: 'Todos' },
              { id: 'open', label: 'Abertas' },
              { id: 'task', label: 'Tarefas' },
              { id: 'event', label: 'Eventos' },
              { id: 'note', label: 'Notas' },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              role="tab"
              aria-selected={viewFilter === f.id}
              className={`journal-ftab ${viewFilter === f.id ? 'active' : ''}`}
              onClick={() => setViewFilter(f.id)}
            >
              {f.label}
            </button>
          ))}
        </div>
        {totalTasks > 0 && (
          <span className="small muted" style={{ fontVariantNumeric: 'tabular-nums' }}>
            {doneTasks.length}/{totalTasks}
          </span>
        )}
      </div>

      {/* Composer único (estilo Things 3 / Linear): entrada + tópico integrados sem quebrar */}
      <form className="journal-composer" onSubmit={add}>
        <div className="journal-comp-main">
          <button
            type="button"
            className="journal-type-btn"
            onClick={() =>
              setType((t) => (t === 'task' ? 'event' : t === 'event' ? 'note' : 'task'))
            }
            title={`Tipo atual: ${type === 'task' ? 'Tarefa (•)' : type === 'event' ? 'Evento (○)' : 'Nota (–)'} — clique para alternar`}
          >
            {type === 'task' ? '•' : type === 'event' ? '○' : '–'}
          </button>
          <input
            className="journal-comp-input"
            placeholder="Adicionar tarefa, evento ou nota…"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          {text.trim() && (
            <button type="submit" className="journal-comp-send" title="Adicionar (Enter)">
              ↵
            </button>
          )}
        </div>
        <div className="journal-comp-foot">
          <TopicSelect value={newTopicId} onChange={setTopicId} />
          {type === 'event' && !parsedPreview.time && (
            <span className="row tight" title="Horário (opcional). Sem horário: dia inteiro.">
              <input type="time" value={time} onChange={(e) => setTime(e.target.value)} style={{ padding: '2px 5px', fontSize: 11 }} />
              {time && (
                <input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} title="Fim (opcional)" style={{ padding: '2px 5px', fontSize: 11 }} />
              )}
            </span>
          )}
          {parsedPreview.detected ? (
            <span className="journal-rapid-badge">{parsedPreview.detected}</span>
          ) : (
            <span className="journal-comp-hint">- nota · o 14:30 · * ★ · ! ideia</span>
          )}
        </div>
      </form>

      {/* Lista de bullets */}
      <ul className="bullets">
        {visibleBullets.map((b, idx) => {
          const subs = b.subtasks ?? []
          const subsDone = subs.filter((s) => s.done).length
          const subsOpen = Boolean(expandedSubs[b.id])
          const prevTask =
            b.type === 'task'
              ? [...visibleBullets.slice(0, idx)].reverse().find((item) => item.type === 'task')
              : undefined
          return (
            <li key={b.id} className="bullet-item">
              <div className={`bullet ${b.status} ${b.signifier ? `sig-${b.signifier}` : ''}`}>
                {b.signifier && (
                  <button
                    type="button"
                    className={`bullet-sig ${b.signifier}`}
                    title={b.signifier === 'priority' ? 'Prioridade (clique para alternar)' : 'Ideia (clique para remover)'}
                    onClick={() => void toggleSignifier(b)}
                  >
                    {b.signifier === 'priority' ? '★' : '!'}
                  </button>
                )}
                <button
                  className="sym"
                  title={b.type === 'task' ? 'Clique: concluir / cancelar / reabrir' : undefined}
                  disabled={b.type !== 'task' || b.status === 'migrated'}
                  onClick={() => void db.bullets.update(b.id, { status: NEXT_STATUS[b.status] })}
                >
                  {symbol(b)}
                </button>
                {editing === b.id ? (
                  <BulletEdit bullet={b} onDone={() => setEditing(null)} />
                ) : (
                  <>
                    {b.type === 'event' && b.time && <span className="time">{timeLabel(b)}</span>}
                    <span className="text" onDoubleClick={() => setEditing(b.id)} title="Clique duplo: editar">
                      {renderBulletText(b.text)}
                    </span>
                    {b.status === 'migrated' && b.scheduledTo && (
                      <span className="journal-sched-tag" title={`Movida para ${shortBrDate(b.scheduledTo)}`}>
                        → {shortBrDate(b.scheduledTo)}
                      </span>
                    )}
                    {subs.length > 0 && (
                      <button
                        type="button"
                        className={`chip yt-cat-pill ${subsDone === subs.length ? 'active' : ''}`}
                        onClick={() => setExpandedSubs((e) => ({ ...e, [b.id]: !e[b.id] }))}
                        title="Ver ou adicionar subtarefas"
                      >
                        {subsDone}/{subs.length}
                      </button>
                    )}
                    {b.gcalId && (
                      <span className="gcal-logo" title="Sincronizado com o Google Agenda">
                        <GoogleLogo size={12} />
                      </span>
                    )}
                    <TopicTag topic={b.topicId ? byId.get(b.topicId) : undefined} />
                    <span className="actions">
                      {b.type === 'task' && b.status === 'open' && (
                        <button
                          type="button"
                          className="icon-btn ghost"
                          title="Enviar para a janela Foco"
                          onClick={() => sendToFocus(b)}
                        >
                          <IconPlay size={11} />
                        </button>
                      )}
                      <button
                        type="button"
                        className="icon-btn ghost"
                        title="Alternar marcador (★ Prioridade / ! Ideia)"
                        onClick={() => void toggleSignifier(b)}
                      >
                        {b.signifier === 'priority' ? '!' : '★'}
                      </button>
                      {b.type === 'task' && (
                        <>
                          <button
                            type="button"
                            className="icon-btn ghost"
                            title="Subtarefas"
                            onClick={() => setExpandedSubs((e) => ({ ...e, [b.id]: !e[b.id] }))}
                          >
                            ⊞
                          </button>
                          {prevTask && (
                            <button
                              type="button"
                              className="icon-btn ghost"
                              title={`Tornar subtarefa de "${prevTask.text}"`}
                              onClick={() => void demoteToSubtask(b, prevTask)}
                            >
                              ↘
                            </button>
                          )}
                        </>
                      )}
                      <button type="button" className="icon-btn ghost" title="Editar" onClick={() => setEditing(b.id)}>
                        ✎
                      </button>
                      {b.type === 'task' && b.status === 'migrated' && (
                        <button
                          type="button"
                          className="icon-btn ghost"
                          title="Desfazer migração (voltar tarefa para este dia)"
                          onClick={() => void handleUndoMigrate(b)}
                        >
                          ↩
                        </button>
                      )}
                      {b.type === 'task' && b.status === 'open' && (
                        <>
                          <button
                            type="button"
                            className="icon-btn ghost"
                            title="Migrar para amanhã (>)"
                            onClick={() => void handleMigrate(b, addDays(date, 1))}
                          >
                            &gt;
                          </button>
                          <button
                            type="button"
                            className="icon-btn ghost"
                            title="Agendar para outra data (<)"
                            onClick={() => {
                              setSchedulingId((cur) => (cur === b.id ? null : b.id))
                              setScheduleDate(addDays(date, 2))
                            }}
                          >
                            &lt;
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        className="icon-btn ghost"
                        title="Excluir"
                        onClick={() => void db.bullets.delete(b.id)}
                      >
                        ✕
                      </button>
                    </span>
                  </>
                )}
              </div>

              {/* Popover inline de agendamento (<) para qualquer data */}
              {schedulingId === b.id && (
                <form
                  className="journal-sched-row"
                  onSubmit={(e) => {
                    e.preventDefault()
                    if (!scheduleDate) return
                    void handleMigrate(b, scheduleDate)
                    setSchedulingId(null)
                  }}
                >
                  <span className="small muted">Agendar para:</span>
                  <input
                    type="date"
                    value={scheduleDate}
                    min={addDays(date, 1)}
                    onChange={(e) => setScheduleDate(e.target.value)}
                    style={{ width: 132, padding: '2px 6px', fontSize: 12 }}
                  />
                  <button type="submit" className="primary" style={{ padding: '2px 8px', fontSize: 11 }}>
                    Agendar
                  </button>
                  <button
                    type="button"
                    className="ghost"
                    style={{ padding: '2px 6px', fontSize: 11 }}
                    onClick={() => setSchedulingId(null)}
                  >
                    Cancelar
                  </button>
                </form>
              )}

              {/* Subtarefas expansíveis */}
              {subsOpen && (
                <div className="journal-subtasks">
                  {subs.map((st) => (
                    <div key={st.id} className={`journal-sub-row ${st.done ? 'done' : ''}`}>
                      <label className="row tight" style={{ flex: 1, minWidth: 0, cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={st.done}
                          onChange={() => void toggleSubtask(b, st.id)}
                        />
                        <span className="yt-title">{st.text}</span>
                      </label>
                      <button
                        type="button"
                        className="icon-btn ghost"
                        title="Promover para tarefa principal (deixar de ser subtarefa)"
                        onClick={() => void promoteSubtask(b, st.id)}
                      >
                        ↖
                      </button>
                      <button
                        type="button"
                        className="icon-btn ghost"
                        title="Remover passo"
                        onClick={() => void removeSubtask(b, st.id)}
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                  <form
                    className="row tight"
                    onSubmit={(e) => {
                      e.preventDefault()
                      void addSubtask(b)
                    }}
                  >
                    <input
                      placeholder="+ Adicionar passo (Enter)…"
                      value={subDrafts[b.id] ?? ''}
                      onChange={(e) => setSubDrafts((d) => ({ ...d, [b.id]: e.target.value }))}
                      style={{ padding: '3px 7px', fontSize: 12 }}
                    />
                  </form>
                </div>
              )}
            </li>
          )
        })}
      </ul>

      {visibleBullets.length === 0 && (
        <p className="muted small journal-empty">
          {allBullets.length > 0
            ? 'Nenhum item corresponde a este filtro.'
            : filter
              ? 'Nada deste tópico neste dia.'
              : 'Página em branco. Use prefixos: - nota, o 14:30 evento, * prioridade, ! ideia.'}
        </p>
      )}
    </div>
  )
}

/**
 * Edição completa no lugar (clique duplo no texto ou botão ✎):
 * permite mudar tipo (•/○/–), texto, horário, data e tópico. Enter salva, Esc cancela.
 */
function BulletEdit({ bullet, onDone }: { bullet: Bullet; onDone: () => void }) {
  const [type, setType] = useState<BulletType>(bullet.type)
  const [text, setText] = useState(bullet.text)
  const [date, setDate] = useState(bullet.date)
  const [topicId, setTopicId] = useState(bullet.topicId ?? '')
  const [time, setTime] = useState(bullet.time ?? '')
  const [endTime, setEndTime] = useState(bullet.endTime ?? '')

  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (!text.trim()) return
    const patch: Partial<Bullet> = {
      type,
      text: text.trim(),
      date: date || bullet.date,
      topicId: topicId || undefined,
      time: type === 'event' && time ? time : undefined,
      endTime: type === 'event' && time && endTime > time ? endTime : undefined,
    }
    await db.bullets.update(bullet.id, patch)
    onDone()
  }

  return (
    <form
      className="row tight bullet-edit"
      onSubmit={save}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onDone()
      }}
    >
      <select value={type} onChange={(e) => setType(e.target.value as BulletType)} title="Tipo">
        <option value="task">•</option>
        <option value="event">○</option>
        <option value="note">–</option>
      </select>
      <input autoFocus value={text} onChange={(e) => setText(e.target.value)} />
      {type === 'event' && (
        <>
          <input type="time" value={time} onChange={(e) => setTime(e.target.value)} title="Início (vazio: dia inteiro)" />
          {time && <input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} title="Fim (opcional)" />}
        </>
      )}
      <input type="date" className="date-jump" value={date} onChange={(e) => setDate(e.target.value)} title="Data" />
      <TopicSelect value={topicId} onChange={setTopicId} />
      <button type="submit" className="icon-btn" title="Salvar">
        ✓
      </button>
      <button type="button" className="icon-btn ghost" title="Cancelar" onClick={onDone}>
        ✕
      </button>
    </form>
  )
}
