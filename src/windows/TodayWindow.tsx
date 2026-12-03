import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db'
import { addDays, dateLong, formatMinutes, timeLabel, toISODate, uid } from '../lib/date'
import { migrateBullet, toggleHabit } from '../lib/actions'
import { useFocus } from '../focus/FocusContext'
import { TopicTag, useTopics } from '../components/topics'
import { inTopic, useTopicFilter } from '../topics/context'

export default function TodayWindow() {
  const today = toISODate()
  const { elapsed, state } = useFocus()
  const filter = useTopicFilter().topicId
  const { byId } = useTopics()
  const [quickTask, setQuickTask] = useState('')

  const data = useLiveQuery(async () => {
    const [habits, logs, bullets, sessions] = await Promise.all([
      db.habits.toArray(),
      db.habitLogs.where('date').equals(today).toArray(),
      db.bullets.where('date').equals(today).toArray(),
      db.focusSessions.where('date').equals(today).toArray(),
    ])
    return {
      habits: habits.filter((h) => !h.archived && inTopic(h.topicId, filter)),
      done: new Set(logs.map((l) => l.habitId)),
      tasks: bullets.filter((b) => b.type === 'task' && inTopic(b.topicId, filter)),
      events: bullets
        .filter((b) => b.type === 'event' && inTopic(b.topicId, filter))
        .sort((a, b) => (a.time ?? '').localeCompare(b.time ?? '')),
      focusSec: sessions.filter((s) => inTopic(s.topicId, filter)).reduce((a, s) => a + s.durationSec, 0),
    }
  }, [today, filter])

  if (!data) return null
  const live = state.status !== 'idle' && inTopic(state.topicId || undefined, filter) ? elapsed : 0
  const habitsDone = data.habits.filter((h) => data.done.has(h.id)).length
  const tasksDone = data.tasks.filter((t) => t.status === 'done').length
  const openTasks = data.tasks.filter((t) => t.status === 'open')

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
      createdAt: Date.now(),
    })
    setQuickTask('')
  }

  return (
    <div className="stack">
      <div className="muted cap">{dateLong(today)}</div>
      <div className="tiles">
        <div className="tile">
          <div className="tile-value">{formatMinutes(data.focusSec + live)}</div>
          <div className="tile-label">foco hoje</div>
        </div>
        <div className="tile">
          <div className="tile-value">
            {habitsDone}/{data.habits.length}
          </div>
          <div className="tile-label">hábitos</div>
        </div>
        <div className="tile">
          <div className="tile-value">
            {tasksDone}/{data.tasks.length}
          </div>
          <div className="tile-label">tarefas</div>
        </div>
      </div>

      {data.events.length > 0 && (
        <section>
          <h4>Agenda de hoje</h4>
          <ul className="plain agenda">
            {data.events.map((e) => (
              <li key={e.id} className="row tight">
                <span className="time">{timeLabel(e) || 'dia todo'}</span>
                <span className="text" style={{ flex: 1 }}>
                  {e.text}
                </span>
                {e.gcalId && (
                  <span className="gcal" title="Sincronizado com o Google Agenda">
                    G
                  </span>
                )}
                <TopicTag topic={e.topicId ? byId.get(e.topicId) : undefined} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {data.habits.length > 0 && (
        <section>
          <h4>Hábitos de hoje</h4>
          {data.habits.map((h) => (
            <label key={h.id} className="check-row">
              <input type="checkbox" checked={data.done.has(h.id)} onChange={() => toggleHabit(h.id, today)} />
              <span className="dot" style={{ background: h.color }} />
              <span style={{ flex: 1 }}>{h.name}</span>
              <TopicTag topic={h.topicId ? byId.get(h.topicId) : undefined} />
            </label>
          ))}
        </section>
      )}

      <section>
        <h4>Tarefas abertas</h4>
        {openTasks.length > 0 ? (
          <ul className="plain">
            {openTasks.map((t) => (
              <li key={t.id} className="check-row">
                <input
                  type="checkbox"
                  checked={false}
                  title="Concluir tarefa"
                  onChange={() => db.bullets.update(t.id, { status: 'done' })}
                />
                <span className="text" style={{ flex: 1 }}>
                  {t.text}
                </span>
                <TopicTag topic={t.topicId ? byId.get(t.topicId) : undefined} />
                <button
                  className="icon-btn ghost"
                  title="Migrar para amanhã"
                  onClick={() => migrateBullet(t, addDays(today, 1))}
                >
                  &gt;
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted small">Todas as tarefas de hoje estão concluídas.</p>
        )}
        <form className="row" style={{ marginTop: 6 }} onSubmit={addQuickTask}>
          <input
            placeholder="+ Nova tarefa rápida para hoje…"
            value={quickTask}
            onChange={(e) => setQuickTask(e.target.value)}
          />
        </form>
      </section>
    </div>
  )
}
