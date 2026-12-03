import { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, type BulletType } from '../db/db'
import { dateLong, parseISODate, selectJournalDate, timeLabel, toISODate, uid } from '../lib/date'
import { TopicSelect, TopicTag, useTopics } from '../components/topics'
import { inTopic, useTopicFilter } from '../topics/context'
import type { WindowProps } from './types'

const WEEKDAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']
const monthFmt = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' })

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

/**
 * Janela de Calendário mensal:
 * Mostra os eventos (○, inclusive do Google Agenda), tarefas (•) e foco de cada
 * dia do mês. Clicar num dia seleciona a data aqui e também navega o Diário.
 */
export default function CalendarWindow({ win, setConfig }: WindowProps) {
  const today = toISODate()
  const selected = (win.config?.selectedDate as string) ?? today
  const selectedDate = parseISODate(selected)
  const [viewYear, setViewYear] = useState(() => selectedDate.getFullYear())
  const [viewMonth, setViewMonth] = useState(() => selectedDate.getMonth())

  const filter = useTopicFilter().topicId
  const { byId } = useTopics()

  const [newType, setNewType] = useState<BulletType>('event')
  const [newText, setNewText] = useState('')
  const [newTime, setNewTime] = useState('')
  const [topicId, setTopicId] = useState<string>()
  const activeTopicId = topicId ?? filter

  const cells = useMemo(() => monthCells(viewYear, viewMonth), [viewYear, viewMonth])
  const rangeStart = cells[0].iso
  const rangeEnd = cells[cells.length - 1].iso

  const data = useLiveQuery(async () => {
    const [bullets, sessions] = await Promise.all([
      db.bullets.where('date').between(rangeStart, rangeEnd, true, true).toArray(),
      db.focusSessions.where('date').between(rangeStart, rangeEnd, true, true).toArray(),
    ])
    const filteredBullets = bullets.filter((b) => inTopic(b.topicId, filter))
    const filteredSessions = sessions.filter((s) => inTopic(s.topicId, filter))

    const byDate = new Map<
      string,
      {
        events: typeof filteredBullets
        openTasks: number
        doneTasks: number
        focusMin: number
      }
    >()

    for (const b of filteredBullets) {
      let entry = byDate.get(b.date)
      if (!entry) {
        entry = { events: [], openTasks: 0, doneTasks: 0, focusMin: 0 }
        byDate.set(b.date, entry)
      }
      if (b.type === 'event') entry.events.push(b)
      else if (b.type === 'task') {
        if (b.status === 'open') entry.openTasks++
        else if (b.status === 'done') entry.doneTasks++
      }
    }

    for (const s of filteredSessions) {
      let entry = byDate.get(s.date)
      if (!entry) {
        entry = { events: [], openTasks: 0, doneTasks: 0, focusMin: 0 }
        byDate.set(s.date, entry)
      }
      entry.focusMin += Math.round(s.durationSec / 60)
    }

    for (const entry of byDate.values()) {
      entry.events.sort((a, b) => (a.time ?? '').localeCompare(b.time ?? ''))
    }

    const dayBullets = filteredBullets
      .filter((b) => b.date === selected)
      .sort((a, b) => {
        const oa = a.type === 'event' ? `0 ${a.time ?? ''}` : `1 ${String(a.createdAt).padStart(15, '0')}`
        const ob = b.type === 'event' ? `0 ${b.time ?? ''}` : `1 ${String(b.createdAt).padStart(15, '0')}`
        return oa.localeCompare(ob)
      })

    return { byDate, dayBullets }
  }, [rangeStart, rangeEnd, filter, selected])

  function shiftMonth(delta: number) {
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

  async function addQuick(e: React.FormEvent) {
    e.preventDefault()
    if (!newText.trim()) return
    await db.bullets.add({
      id: uid(),
      date: selected,
      type: newType,
      status: 'open',
      text: newText.trim(),
      topicId: activeTopicId || undefined,
      createdAt: Date.now(),
      ...(newType === 'event' && newTime ? { time: newTime } : {}),
    })
    setNewText('')
    setNewTime('')
  }

  const monthLabel = monthFmt.format(new Date(viewYear, viewMonth, 1))

  return (
    <div className="stack cal-win">
      <div className="row between">
        <button className="ghost" onClick={() => shiftMonth(-1)} title="Mês anterior">
          ‹
        </button>
        <div className="row tight">
          <strong className="cap">{monthLabel}</strong>
          {(selected !== today || viewMonth !== parseISODate(today).getMonth()) && (
            <button className="chip" onClick={() => pickDay(today)} title="Voltar para hoje">
              Hoje
            </button>
          )}
        </div>
        <button className="ghost" onClick={() => shiftMonth(1)} title="Próximo mês">
          ›
        </button>
      </div>

      <div className="cal-grid">
        {WEEKDAYS.map((w) => (
          <div key={w} className="cal-head">
            {w}
          </div>
        ))}
        {cells.map((c) => {
          const info = data?.byDate.get(c.iso)
          const isToday = c.iso === today
          const isSelected = c.iso === selected
          return (
            <button
              key={c.iso}
              type="button"
              className={`cal-day ${c.inMonth ? '' : 'out'} ${isToday ? 'today' : ''} ${isSelected ? 'selected' : ''}`}
              onClick={() => pickDay(c.iso)}
            >
              <div className="cal-day-top">
                <span className="cal-num">{c.day}</span>
                {info && (info.openTasks > 0 || info.doneTasks > 0) && (
                  <span className="cal-tasks" title={`${info.openTasks} aberta(s), ${info.doneTasks} concluída(s)`}>
                    {info.openTasks > 0 ? `•${info.openTasks}` : `✓${info.doneTasks}`}
                  </span>
                )}
              </div>
              <div className="cal-events">
                {info?.events.slice(0, 2).map((ev) => {
                  const topic = ev.topicId ? byId.get(ev.topicId) : undefined
                  return (
                    <div
                      key={ev.id}
                      className="cal-ev"
                      style={topic ? { borderLeftColor: topic.color } : undefined}
                      title={`${ev.time ? ev.time + ' ' : ''}${ev.text}`}
                    >
                      {ev.time && <span className="cal-ev-time">{ev.time}</span>}
                      <span>{ev.text}</span>
                    </div>
                  )
                })}
                {info && info.events.length > 2 && (
                  <div className="cal-more">+{info.events.length - 2} mais</div>
                )}
              </div>
            </button>
          )
        })}
      </div>

      <section className="cal-detail">
        <div className="row between">
          <h4 className="cap" style={{ margin: 0 }}>
            {dateLong(selected)}
          </h4>
          <small className="muted">{data?.dayBullets.length ?? 0} item(ns)</small>
        </div>

        {data?.dayBullets && data.dayBullets.length > 0 && (
          <ul className="plain cal-day-list">
            {data.dayBullets.map((b) => (
              <li key={b.id} className={`row tight ${b.status === 'done' ? 'done' : ''}`}>
                <button
                  type="button"
                  className="sym"
                  disabled={b.type !== 'task'}
                  onClick={() => db.bullets.update(b.id, { status: b.status === 'done' ? 'open' : 'done' })}
                >
                  {b.type === 'event' ? '○' : b.type === 'note' ? '–' : b.status === 'done' ? '×' : '•'}
                </button>
                {b.type === 'event' && b.time && <span className="time">{timeLabel(b)}</span>}
                <span className="text" style={{ flex: 1 }}>
                  {b.text}
                </span>
                {b.gcalId && (
                  <span className="gcal" title="Sincronizado com o Google Agenda">
                    G
                  </span>
                )}
                <TopicTag topic={b.topicId ? byId.get(b.topicId) : undefined} />
                <button className="icon-btn ghost" title="Excluir" onClick={() => db.bullets.delete(b.id)}>
                  ✕
                </button>
              </li>
            ))}
          </ul>
        )}

        <form className="row" onSubmit={addQuick}>
          <select value={newType} onChange={(e) => setNewType(e.target.value as BulletType)}>
            <option value="event">○ Evento</option>
            <option value="task">• Tarefa</option>
          </select>
          <input
            placeholder={`Adicionar em ${selected.slice(8, 10)}/${selected.slice(5, 7)}…`}
            value={newText}
            onChange={(e) => setNewText(e.target.value)}
          />
          {newType === 'event' && (
            <input type="time" value={newTime} onChange={(e) => setNewTime(e.target.value)} title="Horário (opcional)" />
          )}
          <TopicSelect value={activeTopicId} onChange={setTopicId} />
          <button type="submit">Adicionar</button>
        </form>
      </section>
    </div>
  )
}
