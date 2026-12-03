import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, type Bullet, type BulletStatus, type BulletType } from '../db/db'
import { addDays, dateLong, onSelectJournalDate, timeLabel, toISODate, uid } from '../lib/date'
import { migrateBullet } from '../lib/actions'
import { TopicSelect, TopicTag, useTopics } from '../components/topics'
import { inTopic, useTopicFilter } from '../topics/context'
import type { WindowProps } from './types'

/** Símbolos clássicos do bullet journal */
function symbol(b: Bullet) {
  if (b.type === 'event') return '○'
  if (b.type === 'note') return '–'
  switch (b.status) {
    case 'done':
      return '×'
    case 'migrated':
      return '>'
    case 'cancelled':
      return '•'
    default:
      return '•'
  }
}

/** Eventos primeiro (dia inteiro, depois por horário); o resto na ordem em que foi escrito. */
function order(b: Bullet) {
  if (b.type === 'event') return `0 ${b.time ?? ''}`
  return `1 ${String(b.createdAt).padStart(15, '0')}`
}

const NEXT_STATUS: Record<BulletStatus, BulletStatus> = {
  open: 'done',
  done: 'cancelled',
  cancelled: 'open',
  migrated: 'migrated',
}

export default function JournalWindow({ win, setConfig }: WindowProps) {
  const today = toISODate()
  const date = (win.config?.date as string) ?? today
  const setDate = (d: string) => setConfig({ date: !d || d === today ? undefined : d })
  const { byId } = useTopics()

  const [text, setText] = useState('')
  const [type, setType] = useState<BulletType>('task')
  const filter = useTopicFilter().topicId
  // undefined = acompanha o filtro global
  const [topicId, setTopicId] = useState<string>()
  const newTopicId = topicId ?? filter
  const [time, setTime] = useState('')
  const [endTime, setEndTime] = useState('')
  const [editing, setEditing] = useState<string | null>(null)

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

  async function add(e: React.FormEvent) {
    e.preventDefault()
    if (!text.trim()) return
    await db.bullets.add({
      id: uid(),
      date,
      type,
      status: 'open',
      text: text.trim(),
      topicId: newTopicId || undefined,
      createdAt: Date.now(),
      ...(type === 'event' && time ? { time, endTime: endTime > time ? endTime : undefined } : {}),
    })
    setText('')
    setTime('')
    setEndTime('')
  }

  async function bringOverdue() {
    for (const b of overdue ?? []) await migrateBullet(b, date)
  }

  return (
    <div className="stack">
      <div className="row between">
        <button className="ghost" onClick={() => setDate(addDays(date, -1))} title="Dia anterior">
          ‹
        </button>
        <div className="row tight">
          <button className="ghost cap" onClick={() => setDate(today)} title="Clique para voltar para hoje">
            {dateLong(date)}
          </button>
          <input
            type="date"
            className="date-jump"
            value={date}
            onChange={(e) => e.target.value && setDate(e.target.value)}
            title="Pular para qualquer data"
          />
          {date !== today && (
            <button className="chip" onClick={() => setDate(today)} title="Ir para hoje">
              Hoje
            </button>
          )}
        </div>
        <button className="ghost" onClick={() => setDate(addDays(date, 1))} title="Próximo dia">
          ›
        </button>
      </div>

      {overdue && overdue.length > 0 && (
        <div className="banner">
          {overdue.length} tarefa(s) aberta(s) de dias anteriores.
          <button onClick={bringOverdue}>Migrar para este dia</button>
        </div>
      )}

      <ul className="bullets">
        {bullets?.map((b) => (
          <li key={b.id} className={`bullet ${b.status}`}>
            <button
              className="sym"
              title={b.type === 'task' ? 'Clique: concluir / cancelar / reabrir' : undefined}
              disabled={b.type !== 'task' || b.status === 'migrated'}
              onClick={() => db.bullets.update(b.id, { status: NEXT_STATUS[b.status] })}
            >
              {symbol(b)}
            </button>
            {editing === b.id ? (
              <BulletEdit bullet={b} onDone={() => setEditing(null)} />
            ) : (
              <>
                {b.type === 'event' && b.time && <span className="time">{timeLabel(b)}</span>}
                <span className="text" onDoubleClick={() => setEditing(b.id)} title="Clique duplo: editar">
                  {b.text}
                </span>
                {b.gcalId && (
                  <span className="gcal" title="Também está no Google Agenda">
                    G
                  </span>
                )}
                <TopicTag topic={b.topicId ? byId.get(b.topicId) : undefined} />
                <span className="actions">
                  <button className="icon-btn ghost" title="Editar" onClick={() => setEditing(b.id)}>
                    ✎
                  </button>
                  {b.type === 'task' && b.status === 'open' && (
                    <button className="icon-btn ghost" title="Migrar para amanhã" onClick={() => migrateBullet(b, addDays(date, 1))}>
                      &gt;
                    </button>
                  )}
                  <button className="icon-btn ghost" title="Excluir" onClick={() => db.bullets.delete(b.id)}>
                    ✕
                  </button>
                </span>
              </>
            )}
          </li>
        ))}
      </ul>
      {bullets?.length === 0 && (
        <p className="muted">
          {filter ? 'Nada deste tópico neste dia.' : 'Página em branco. Registre tarefas (•), eventos (○) e notas (–).'}
        </p>
      )}

      <form className="row" onSubmit={add}>
        <select value={type} onChange={(e) => setType(e.target.value as BulletType)} title="Tipo">
          <option value="task">• Tarefa</option>
          <option value="event">○ Evento</option>
          <option value="note">– Nota</option>
        </select>
        <input placeholder="Escreva e tecle Enter" value={text} onChange={(e) => setText(e.target.value)} />
        {type === 'event' && (
          <span className="row tight" title="Horário (opcional). Sem horário: dia inteiro.">
            <input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
            {time && <input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} title="Fim (opcional)" />}
          </span>
        )}
        <TopicSelect value={newTopicId} onChange={setTopicId} />
      </form>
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
      <button type="submit" className="icon-btn" title="Salvar (Enter)">
        ✓
      </button>
      <button type="button" className="icon-btn ghost" title="Cancelar (Esc)" onClick={onDone}>
        ✕
      </button>
    </form>
  )
}
