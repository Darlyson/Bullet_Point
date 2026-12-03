import { useEffect } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db'
import { formatDuration, formatMinutes, toISODate } from '../lib/date'
import { useFocus } from '../focus/FocusContext'
import { TopicSelect, TopicTag, useTopics } from '../components/topics'
import { inTopic, useTopicFilter } from '../topics/context'

export default function FocusWindow() {
  const { state, elapsed, remaining, update, start, pause, finish, discard } = useFocus()
  const { byId } = useTopics()
  const today = toISODate()
  const filter = useTopicFilter().topicId
  const sessions = useLiveQuery(
    async () =>
      (await db.focusSessions.where('date').equals(today).reverse().sortBy('startedAt')).filter((s) => inTopic(s.topicId, filter)),
    [today, filter],
  )
  const openTasks = useLiveQuery(
    async () =>
      (await db.bullets.where('date').equals(today).toArray()).filter(
        (b) => b.type === 'task' && b.status === 'open' && inTopic(b.topicId, filter),
      ),
    [today, filter],
  )
  const idle = state.status === 'idle'

  // Ligou o filtro global com o cronômetro parado: a próxima sessão já vem nesse tópico.
  useEffect(() => {
    if (filter && state.status === 'idle') update({ topicId: filter })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só quando o filtro muda
  }, [filter])

  function onStart() {
    if ('Notification' in window && Notification.permission === 'default') void Notification.requestPermission()
    start()
  }

  function pickTask(taskId: string) {
    const task = openTasks?.find((t) => t.id === taskId)
    if (!task) {
      update({ taskId: '' })
      return
    }
    update({
      taskId: task.id,
      label: task.text,
      topicId: task.topicId ?? state.topicId,
    })
  }

  function startQuickBreak(min: number) {
    update({ mode: 'break', breakMin: min })
    setTimeout(() => onStart(), 20)
  }

  const display = remaining !== null ? remaining : elapsed
  const totalTargetSec = (state.mode === 'break' ? state.breakMin : state.pomodoroMin) * 60
  const progress = remaining !== null ? 1 - remaining / totalTargetSec : null

  return (
    <div className="stack">
      <div className="row">
        <TopicSelect value={state.topicId} onChange={(v) => update({ topicId: v })} />
        <input
          placeholder={state.mode === 'break' ? 'Pausa para descanso…' : 'No que você vai focar?'}
          value={state.label}
          onChange={(e) => update({ label: e.target.value })}
        />
      </div>

      {state.mode !== 'break' && openTasks && openTasks.length > 0 && (
        <div className="row">
          <select
            value={state.taskId}
            onChange={(e) => pickTask(e.target.value)}
            style={{ flex: 1 }}
            title="Vincular a uma tarefa aberta do Diário de hoje"
          >
            <option value="">🎯 Vincular a uma tarefa de hoje (opcional)…</option>
            {openTasks.map((t) => (
              <option key={t.id} value={t.id}>
                • {t.text}
              </option>
            ))}
          </select>
          {state.taskId && (
            <label className="row tight small muted" title="Marca a tarefa como concluída no Diário ao salvar a sessão">
              <input
                type="checkbox"
                checked={state.completeTaskOnFinish}
                onChange={(e) => update({ completeTaskOnFinish: e.target.checked })}
              />
              Concluir ao terminar
            </label>
          )}
        </div>
      )}

      <div className="row between">
        <div className="row tight">
          <select
            value={state.mode}
            disabled={!idle}
            onChange={(e) => update({ mode: e.target.value as 'stopwatch' | 'pomodoro' | 'break' })}
          >
            <option value="stopwatch">⏱ Cronômetro</option>
            <option value="pomodoro">🍅 Pomodoro</option>
            <option value="break">☕ Pausa</option>
          </select>
          {state.mode === 'pomodoro' && (
            <label className="row tight">
              <input
                type="number"
                min={1}
                max={180}
                disabled={!idle}
                value={state.pomodoroMin}
                onChange={(e) => update({ pomodoroMin: Math.max(1, Number(e.target.value) || 25) })}
                style={{ width: 60 }}
              />
              min
            </label>
          )}
          {state.mode === 'break' && (
            <label className="row tight">
              <input
                type="number"
                min={1}
                max={60}
                disabled={!idle}
                value={state.breakMin}
                onChange={(e) => update({ breakMin: Math.max(1, Number(e.target.value) || 5) })}
                style={{ width: 60 }}
              />
              min
            </label>
          )}
        </div>

        {idle && (
          <div className="row tight">
            <button type="button" className="chip" onClick={() => startQuickBreak(5)} title="Iniciar pausa de 5 minutos">
              ☕ 5m
            </button>
            <button type="button" className="chip" onClick={() => startQuickBreak(15)} title="Iniciar pausa de 15 minutos">
              ☕ 15m
            </button>
          </div>
        )}
      </div>

      <div className={`timer ${state.status}`}>{formatDuration(display)}</div>
      {progress !== null && (
        <div className="progress">
          <div style={{ width: `${progress * 100}%` }} />
        </div>
      )}

      <div className="row center">
        {state.status !== 'running' ? (
          <button className="primary" onClick={onStart}>
            {idle ? (state.mode === 'break' ? '▶ Iniciar pausa' : '▶ Iniciar') : '▶ Continuar'}
          </button>
        ) : (
          <button onClick={pause}>⏸ Pausar</button>
        )}
        {!idle && (
          <>
            <button onClick={() => void finish()}>
              {state.mode === 'break' ? '■ Encerrar pausa' : '■ Finalizar e salvar'}
            </button>
            <button className="ghost" onClick={discard} title="Descartar sem salvar">
              Descartar
            </button>
          </>
        )}
      </div>

      <section>
        <h4>Sessões de hoje</h4>
        <ul className="plain sessions">
          {sessions?.map((s) => (
            <li key={s.id}>
              <span className="num">{formatMinutes(s.durationSec)}</span>
              <span className="text">{s.label || 'Sem descrição'}</span>
              <TopicTag topic={s.topicId ? byId.get(s.topicId) : undefined} />
              <button className="icon-btn ghost" title="Excluir sessão" onClick={() => db.focusSessions.delete(s.id)}>
                ✕
              </button>
            </li>
          ))}
        </ul>
        {sessions?.length === 0 && (
          <p className="muted">{filter ? 'Nenhuma sessão deste tópico hoje.' : 'Nenhuma sessão ainda hoje.'}</p>
        )}
      </section>
    </div>
  )
}
