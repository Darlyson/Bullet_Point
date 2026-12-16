import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db'
import { openNoteByTitle, selectCalendarDate, selectJournalDate, timeLabel, toISODate } from '../lib/date'
import { useTopicFilter } from '../topics/context'
import { useTopics } from './topics'
import { useFocus } from '../focus/FocusContext'
import { toggleHabit } from '../lib/actions'

interface PaletteItem {
  id: string
  group: 'Ações' | 'Notas' | 'Tarefas & Eventos' | 'Hábitos' | 'Tópicos'
  icon: string
  title: string
  subtitle?: string
  color?: string
  onRun: () => void
}

interface Props {
  open: boolean
  onClose: () => void
}

/** Busca global rápida (Ctrl+K) em Notas, Tarefas, Eventos, Hábitos e Tópicos. */
export default function CommandPalette({ open, onClose }: Props) {
  const [query, setQuery] = useState('')
  const [activeIdx, setActiveIdx] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const filter = useTopicFilter()
  const { topics, byId } = useTopics()
  const focus = useFocus()

  const data = useLiveQuery(
    async () => {
      if (!open) return null
      const [notes, bullets, habits] = await Promise.all([
        db.notes.orderBy('updatedAt').reverse().toArray(),
        db.bullets.orderBy('date').reverse().limit(400).toArray(),
        db.habits.toArray(),
      ])
      return {
        notes,
        bullets: bullets.filter((b) => !b.date.startsWith('month:')),
        habits: habits.filter((h) => !h.archived),
      }
    },
    [open],
  )

  useEffect(() => {
    if (!open) return
    setQuery('')
    setActiveIdx(0)
    window.setTimeout(() => inputRef.current?.focus(), 20)
  }, [open])

  const items = useMemo<PaletteItem[]>(() => {
    if (!open || !data) return []
    const q = query.trim().toLowerCase()
    const results: PaletteItem[] = []
    const today = toISODate()

    // Ações rápidas
    const actions: PaletteItem[] = [
      {
        id: 'act-focus',
        group: 'Ações',
        icon: '⏱',
        title: focus.state.status === 'running' ? 'Pausar cronômetro de Foco' : 'Iniciar cronômetro de Foco',
        subtitle: focus.state.label || 'Foco',
        onRun: () => {
          if (focus.state.status === 'running') focus.pause()
          else focus.start()
          onClose()
        },
      },
      {
        id: 'act-today',
        group: 'Ações',
        icon: '☀',
        title: 'Ir para Hoje no Diário e Calendário',
        subtitle: today,
        onRun: () => {
          selectJournalDate(today)
          selectCalendarDate(today)
          onClose()
        },
      },
    ]
    if (filter.topicId) {
      actions.unshift({
        id: 'act-clear-topic',
        group: 'Ações',
        icon: '◆',
        title: 'Limpar filtro global de tópico',
        subtitle: 'Mostrar todos os tópicos',
        onRun: () => {
          filter.setTopicId('')
          onClose()
        },
      })
    }
    for (const a of actions) {
      if (!q || a.title.toLowerCase().includes(q) || (a.subtitle ?? '').toLowerCase().includes(q)) {
        results.push(a)
      }
    }

    // Notas
    const matchedNotes = data.notes
      .filter((n) => !q || n.title.toLowerCase().includes(q) || n.content.toLowerCase().includes(q))
      .slice(0, q ? 8 : 4)
    for (const n of matchedNotes) {
      const topic = n.topicId ? byId.get(n.topicId) : undefined
      results.push({
        id: `n-${n.id}`,
        group: 'Notas',
        icon: n.pinned ? '📌' : '✎',
        title: n.title || 'Sem título',
        subtitle: topic?.name ?? 'Abrir em Notas',
        color: topic?.color,
        onRun: () => {
          openNoteByTitle(n.title)
          onClose()
        },
      })
    }

    // Tarefas e Eventos
    const matchedBullets = data.bullets
      .filter(
        (b) =>
          !q ||
          b.text.toLowerCase().includes(q) ||
          (b.description ?? '').toLowerCase().includes(q) ||
          b.date.includes(q),
      )
      .slice(0, q ? 10 : 5)
    for (const b of matchedBullets) {
      const topic = b.topicId ? byId.get(b.topicId) : undefined
      const brDate = `${b.date.slice(8, 10)}/${b.date.slice(5, 7)}/${b.date.slice(0, 4)}`
      const tl = b.type === 'event' && b.time ? ` · ${timeLabel(b)}` : ''
      results.push({
        id: `b-${b.id}`,
        group: 'Tarefas & Eventos',
        icon: b.type === 'event' ? '○' : b.type === 'note' ? '–' : b.status === 'done' ? '×' : '•',
        title: b.text,
        subtitle: `${brDate}${tl}${topic ? ` · ${topic.name}` : ''}`,
        color: topic?.color,
        onRun: () => {
          selectJournalDate(b.date)
          selectCalendarDate(b.date)
          onClose()
        },
      })
    }

    // Hábitos
    const matchedHabits = data.habits
      .filter((h) => !q || h.name.toLowerCase().includes(q))
      .slice(0, q ? 6 : 3)
    for (const h of matchedHabits) {
      results.push({
        id: `h-${h.id}`,
        group: 'Hábitos',
        icon: h.icon || '✔',
        title: h.name,
        subtitle: 'Clique para registrar check-in hoje',
        color: h.color,
        onRun: () => {
          void toggleHabit(h.id, today, h)
          onClose()
        },
      })
    }

    // Tópicos
    const matchedTopics = topics
      .filter((t) => !q || t.name.toLowerCase().includes(q))
      .slice(0, q ? 6 : 4)
    for (const t of matchedTopics) {
      results.push({
        id: `t-${t.id}`,
        group: 'Tópicos',
        icon: '◆',
        title: `Filtrar por ${t.name}`,
        subtitle: 'Aplica filtro global de tópico',
        color: t.color,
        onRun: () => {
          filter.setTopicId(t.id)
          onClose()
        },
      })
    }

    return results
  }, [open, data, query, topics, byId, filter, focus, onClose])

  const safeIdx = items.length > 0 ? Math.min(activeIdx, items.length - 1) : 0

  if (!open) return null

  return createPortal(
    <div
      className="cmd-backdrop"
      onClick={onClose}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          onClose()
        } else if (e.key === 'ArrowDown') {
          e.preventDefault()
          setActiveIdx((i) => (items.length ? (i + 1) % items.length : 0))
        } else if (e.key === 'ArrowUp') {
          e.preventDefault()
          setActiveIdx((i) => (items.length ? (i - 1 + items.length) % items.length : 0))
        } else if (e.key === 'Enter' && items[safeIdx]) {
          e.preventDefault()
          items[safeIdx].onRun()
        }
      }}
    >
      <div className="cmd-palette" onClick={(e) => e.stopPropagation()}>
        <div className="cmd-head">
          <span className="muted" aria-hidden="true">
            🔍
          </span>
          <input
            ref={inputRef}
            className="cmd-input"
            placeholder="Buscar tarefas, eventos, notas, hábitos ou tópicos…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setActiveIdx(0)
            }}
          />
          <kbd className="cmd-kbd">Esc</kbd>
        </div>

        <div className="cmd-list">
          {items.length > 0 ? (
            items.map((item, idx) => {
              const showGroup = idx === 0 || items[idx - 1].group !== item.group
              return (
                <div key={item.id}>
                  {showGroup && <div className="cmd-group">{item.group}</div>}
                  <button
                    type="button"
                    className={`cmd-item ${idx === safeIdx ? 'active' : ''}`}
                    onMouseEnter={() => setActiveIdx(idx)}
                    onClick={item.onRun}
                  >
                    <span className="cmd-ic" style={item.color ? { color: item.color } : undefined}>
                      {item.icon}
                    </span>
                    <span className="cmd-title yt-title">{item.title}</span>
                    {item.subtitle && <span className="cmd-sub muted">{item.subtitle}</span>}
                  </button>
                </div>
              )
            })
          ) : (
            <div className="cmd-empty muted small">Nenhum resultado para “{query}”.</div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}
