import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db'
import { uid } from '../lib/date'
import { TopicSelect, useTopics } from '../components/topics'
import { inTopic, useTopicFilter } from '../topics/context'
import type { WindowProps } from './types'

const CHECK_RE = /^(\s*-\s*\[)([ xX])(\]\s*)(.*)$/

export default function NotesWindow({ win, setConfig }: WindowProps) {
  const noteId = (win.config?.noteId as string) ?? ''
  const global = useTopicFilter().topicId
  // O filtro global (barra de cima) tem prioridade sobre o filtro desta janela.
  const filter = global || ((win.config?.topicId as string) ?? '')
  const [search, setSearch] = useState('')
  const { byId } = useTopics()

  const rawNotes = useLiveQuery(() => db.notes.toArray(), []) ?? []
  const notes = [...rawNotes].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt - a.updatedAt)
  const visible = notes.filter(
    (n) =>
      inTopic(n.topicId, filter) &&
      (!search || (n.title + ' ' + n.content).toLowerCase().includes(search.toLowerCase())),
  )
  const current = notes.find((n) => n.id === noteId)

  // Edição em estado local (evita o cursor "pular" enquanto o banco salva).
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [loadedId, setLoadedId] = useState('')
  if (current && current.id !== loadedId) {
    setLoadedId(current.id)
    setTitle(current.title)
    setContent(current.content)
  }

  function save(patch: { title?: string; content?: string; topicId?: string; pinned?: boolean }) {
    if (!current) return
    void db.notes.update(current.id, { ...patch, updatedAt: Date.now() })
  }

  async function create() {
    const id = uid()
    const now = Date.now()
    await db.notes.add({
      id,
      title: 'Nova nota',
      content: '',
      topicId: filter || undefined,
      pinned: false,
      createdAt: now,
      updatedAt: now,
    })
    setConfig({ noteId: id })
  }

  async function remove() {
    if (!current || !confirm(`Excluir "${current.title}"?`)) return
    await db.notes.delete(current.id)
    setConfig({ noteId: undefined })
  }

  function addChecklistItem() {
    if (!current) return
    const prefix = content && !content.endsWith('\n') ? '\n' : ''
    const next = `${content}${prefix}- [ ] `
    setContent(next)
    save({ content: next })
  }

  function toggleChecklistLine(lineIndex: number) {
    const lines = content.split('\n')
    const line = lines[lineIndex]
    if (line === undefined) return
    const m = line.match(CHECK_RE)
    if (!m) return
    const nextMark = m[2].toLowerCase() === 'x' ? ' ' : 'x'
    lines[lineIndex] = `${m[1]}${nextMark}${m[3]}${m[4]}`
    const next = lines.join('\n')
    setContent(next)
    save({ content: next })
  }

  const checklistItems = content
    .split('\n')
    .map((line, index) => {
      const m = line.match(CHECK_RE)
      if (!m) return null
      return { index, checked: m[2].toLowerCase() === 'x', text: m[4] }
    })
    .filter((x): x is { index: number; checked: boolean; text: string } => x !== null)

  return (
    <div className="notes">
      <aside className="notes-list">
        <div className="row">
          <button onClick={create}>+ Nota</button>
        </div>
        <input placeholder="Buscar…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <TopicSelect
          allowAll
          value={filter}
          disabled={!!global}
          title={global ? 'Filtro global ativo (barra de cima)' : 'Filtrar esta janela'}
          onChange={(v) => setConfig({ topicId: v })}
        />
        <ul className="plain">
          {visible.map((n) => {
            const t = n.topicId ? byId.get(n.topicId) : undefined
            return (
              <li key={n.id}>
                <button className={`list-item ${n.id === noteId ? 'active' : ''}`} onClick={() => setConfig({ noteId: n.id })}>
                  {n.pinned && <span title="Fixada no topo">📌</span>}
                  {t && <span className="dot" style={{ background: t.color }} />}
                  <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {n.title || 'Sem título'}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      </aside>

      <section className="notes-editor">
        {current ? (
          <>
            <div className="row">
              <input
                className="title-input"
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value)
                  save({ title: e.target.value })
                }}
              />
              <button
                type="button"
                className={`chip ${current.pinned ? 'active' : ''}`}
                title={current.pinned ? 'Desafixar do topo' : 'Fixar nota no topo'}
                onClick={() => save({ pinned: !current.pinned })}
              >
                📌
              </button>
              <button
                type="button"
                className="chip"
                title="Inserir item de checklist (- [ ])"
                onClick={addChecklistItem}
              >
                ☑ +Item
              </button>
              <TopicSelect value={current.topicId ?? ''} onChange={(v) => save({ topicId: v || undefined })} />
              <button className="icon-btn ghost" title="Excluir nota" onClick={remove}>
                🗑
              </button>
            </div>

            {checklistItems.length > 0 && (
              <div className="note-checklist">
                {checklistItems.map((item) => (
                  <label key={item.index} className={`check-row ${item.checked ? 'done' : ''}`}>
                    <input
                      type="checkbox"
                      checked={item.checked}
                      onChange={() => toggleChecklistLine(item.index)}
                    />
                    <span>{item.text || '(item sem texto)'}</span>
                  </label>
                ))}
              </div>
            )}

            <textarea
              value={content}
              placeholder="Escreva aqui… (dica: use '- [ ] tarefa' para criar checklists clicáveis)"
              onChange={(e) => {
                setContent(e.target.value)
                save({ content: e.target.value })
              }}
            />
          </>
        ) : (
          <p className="muted">Selecione ou crie uma nota.</p>
        )}
      </section>
    </div>
  )
}
