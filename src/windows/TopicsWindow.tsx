import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db'
import { formatMinutes, lastNDays, uid } from '../lib/date'
import { TOPIC_COLORS } from '../lib/palette'
import { useTopicFilter } from '../topics/context'

/**
 * Tópicos ligam tudo: visual compacto em grade para caber perfeitamente
 * abaixo de Hábitos, com troca rápida de cor (que também atualiza a cor dos
 * hábitos vinculados) e filtro global com 1 clique.
 */
export default function TopicsWindow() {
  const [name, setName] = useState('')
  const [color, setColor] = useState(TOPIC_COLORS[0])
  const [pickerId, setPickerId] = useState<string | null>(null)
  const filter = useTopicFilter()

  const data = useLiveQuery(async () => {
    const since = lastNDays(30)[0]
    const [topics, habits, notes, bullets, sessions] = await Promise.all([
      db.topics.toArray(),
      db.habits.toArray(),
      db.notes.toArray(),
      db.bullets.toArray(),
      db.focusSessions.where('date').aboveOrEqual(since).toArray(),
    ])
    return topics
      .sort((a, b) => a.createdAt - b.createdAt)
      .map((t) => ({
        topic: t,
        habits: habits.filter((h) => h.topicId === t.id && !h.archived).length,
        notes: notes.filter((n) => n.topicId === t.id).length,
        openTasks: bullets.filter((b) => b.topicId === t.id && b.type === 'task' && b.status === 'open').length,
        focusSec: sessions.filter((s) => s.topicId === t.id).reduce((a, s) => a + s.durationSec, 0),
      }))
  }, [])

  async function add(e: React.FormEvent) {
    e.preventDefault()
    if (!name.trim()) return
    const nextColor = color || TOPIC_COLORS[(data?.length ?? 0) % TOPIC_COLORS.length]
    await db.topics.add({ id: uid(), name: name.trim(), color: nextColor, createdAt: Date.now() })
    setName('')
    setColor(TOPIC_COLORS[((data?.length ?? 0) + 1) % TOPIC_COLORS.length])
  }

  async function changeTopicColor(topicId: string, nextColor: string) {
    await db.transaction('rw', db.topics, db.habits, async () => {
      await db.topics.update(topicId, { color: nextColor })
      await db.habits.where('topicId').equals(topicId).modify({ color: nextColor })
    })
    setPickerId(null)
  }

  async function renameTopic(topicId: string, currentName: string) {
    const next = prompt('Renomear tópico:', currentName)?.trim()
    if (next && next !== currentName) {
      await db.topics.update(topicId, { name: next })
    }
  }

  async function remove(id: string, topicName: string) {
    if (!confirm(`Excluir o tópico "${topicName}"? Os itens vinculados ficam, mas sem tópico.`)) return
    await db.transaction('rw', [db.topics, db.habits, db.notes, db.bullets, db.focusSessions], async () => {
      await db.topics.delete(id)
      for (const table of ['habits', 'notes', 'bullets', 'focusSessions']) {
        await db.table(table).where('topicId').equals(id).modify({ topicId: undefined })
      }
    })
  }

  return (
    <div className="stack">
      <form className="row tight" onSubmit={add}>
        <div className="color-dots">
          {TOPIC_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              className={`color-swatch ${color === c ? 'selected' : ''}`}
              style={{ background: c }}
              onClick={() => setColor(c)}
              title="Escolher cor"
            />
          ))}
        </div>
        <input
          placeholder="Novo tópico (ex.: Inglês, Saúde)…"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button type="submit" className="primary">
          + Criar
        </button>
      </form>

      <div className="topics-grid">
        {data?.map(({ topic, habits, notes, openTasks, focusSec }) => {
          const isFiltered = filter.topicId === topic.id
          return (
            <div
              key={topic.id}
              className={`topic-pill-card ${isFiltered ? 'active' : ''}`}
              style={isFiltered ? { borderColor: topic.color } : undefined}
            >
              <div className="row between">
                <div className="row tight" style={{ minWidth: 0, flex: 1 }}>
                  <button
                    type="button"
                    className="color-swatch"
                    style={{ background: topic.color }}
                    title="Mudar cor do tópico"
                    onClick={() => setPickerId(pickerId === topic.id ? null : topic.id)}
                  />
                  <button
                    type="button"
                    className="topic-name-btn"
                    onClick={() => filter.toggle(topic.id)}
                    onDoubleClick={() => void renameTopic(topic.id, topic.name)}
                    title="Clique: filtrar tudo por este tópico · Clique duplo: renomear"
                  >
                    {topic.name}
                  </button>
                </div>
                <span className="row tight">
                  <button
                    type="button"
                    className="icon-btn ghost"
                    title="Renomear"
                    onClick={() => void renameTopic(topic.id, topic.name)}
                  >
                    ✎
                  </button>
                  <button
                    type="button"
                    className="icon-btn ghost"
                    title="Excluir tópico"
                    onClick={() => void remove(topic.id, topic.name)}
                  >
                    ✕
                  </button>
                </span>
              </div>

              {pickerId === topic.id && (
                <div className="color-dots" style={{ marginTop: 4 }}>
                  {TOPIC_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      className={`color-swatch ${topic.color === c ? 'selected' : ''}`}
                      style={{ background: c }}
                      onClick={() => void changeTopicColor(topic.id, c)}
                    />
                  ))}
                </div>
              )}

              <div className="topic-badges" onClick={() => filter.toggle(topic.id)}>
                {habits > 0 && <span title="Hábitos ativos">✔ {habits}</span>}
                {openTasks > 0 && <span title="Tarefas abertas">• {openTasks}</span>}
                {notes > 0 && <span title="Notas">✎ {notes}</span>}
                {focusSec > 0 && <span title="Foco nos últimos 30 dias">⏱ {formatMinutes(focusSec)}</span>}
                {habits === 0 && openTasks === 0 && notes === 0 && focusSec === 0 && (
                  <span className="muted">Sem itens ainda</span>
                )}
              </div>
            </div>
          )
        })}
      </div>

      {data?.length === 0 && (
        <p className="muted small">Crie tópicos para organizar e filtrar hábitos, tarefas, notas e foco.</p>
      )}
    </div>
  )
}
