import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, type FocusRating, type FocusSession } from '../db/db'
import { formatDuration, formatMinutes, useToday } from '../lib/date'
import { useFocus } from '../focus/FocusContext'
import { AMBIENT_OPTIONS, ambientAudio, type AmbientKind } from '../focus/ambientAudio'
import { TopicSelect, TopicTag, useTopics } from '../components/topics'
import { inTopic, useTopicFilter } from '../topics/context'
import { IconClose, IconPause, IconPlay, IconPlus, IconSettings, IconVolumeHigh } from './YouTubeIcons'

const POMO_PRESETS = [15, 25, 50, 90]
const BREAK_PRESETS = [5, 10, 15]

const RATINGS: { id: FocusRating; emoji: string; label: string }[] = [
  { id: 'focused', emoji: '🎯', label: 'Focado' },
  { id: 'ok', emoji: '😐', label: 'Médio' },
  { id: 'distracted', emoji: '😵', label: 'Distraído' },
]

function toHHMM(ms: number): string {
  const d = new Date(ms)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function fromDateAndHHMM(isoDate: string, hhmm: string): number | null {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm.trim())
  if (!m) return null
  const [y, mo, da] = isoDate.split('-').map(Number)
  if (!y || !mo || !da) return null
  return new Date(y, mo - 1, da, Number(m[1]), Number(m[2]), 0, 0).getTime()
}

function computeRange(isoDate: string, startHHMM: string, endHHMM: string): { startedAt: number; durationSec: number } | null {
  const s = fromDateAndHHMM(isoDate, startHHMM)
  let e = fromDateAndHHMM(isoDate, endHHMM)
  if (s === null || e === null) return null
  if (e <= s) e += 24 * 60 * 60 * 1000 // passou da meia-noite
  const durationSec = Math.max(60, Math.round((e - s) / 1000))
  return { startedAt: s, durationSec }
}

function formatTimeRange(startedAt: number, durationSec: number): string {
  return `${toHHMM(startedAt)}–${toHHMM(startedAt + durationSec * 1000)}`
}

export default function FocusWindow() {
  const {
    state,
    elapsed,
    remaining,
    lastFinishedId,
    lastFinishedTask,
    update,
    start,
    pause,
    finish,
    discard,
    extend,
    resetCycle,
    dismissCheckin,
    saveCheckin,
    addManualSession,
  } = useFocus()
  const { byId } = useTopics()
  const today = useToday()
  const filter = useTopicFilter().topicId

  const sessions = useLiveQuery(
    async () =>
      (await db.focusSessions.where('date').equals(today).reverse().sortBy('startedAt')).filter((s) =>
        inTopic(s.topicId, filter),
      ),
    [today, filter],
  )
  const openTasks = useLiveQuery(
    async () =>
      (await db.bullets.where('date').equals(today).toArray()).filter(
        (b) => b.type === 'task' && b.status === 'open' && inTopic(b.topicId, filter),
      ),
    [today, filter],
  )

  const [showSettings, setShowSettings] = useState(false)
  const [showAmbient, setShowAmbient] = useState(false)
  const [editingGoal, setEditingGoal] = useState(false)
  const [goalDraft, setGoalDraft] = useState(String(state.dailyGoalMin))

  // Som ambiente local
  const [ambientKind, setAmbientKind] = useState<AmbientKind>(() => ambientAudio.getKind())
  const [ambientVol, setAmbientVol] = useState<number>(() => Math.round(ambientAudio.getVolume() * 100))

  // Check-in pós-sessão
  const [checkinRating, setCheckinRating] = useState<FocusRating>('focused')
  const [checkinNote, setCheckinNote] = useState('')
  const [checkinCompleteTask, setCheckinCompleteTask] = useState(false)

  // Registro manual (com hora de início e término)
  const [showManual, setShowManual] = useState(false)
  const [manualStart, setManualStart] = useState(() => toHHMM(Date.now() - 25 * 60_000))
  const [manualEnd, setManualEnd] = useState(() => toHHMM(Date.now()))
  const [manualLabel, setManualLabel] = useState('')
  const [manualTopic, setManualTopic] = useState<string>('')
  const [manualRating, setManualRating] = useState<FocusRating | ''>('')

  // Edição inline de sessão já gravada
  const [editingId, setEditingId] = useState<string | null>(null)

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

  function handleAmbientChange(kind: AmbientKind) {
    setAmbientKind(kind)
    ambientAudio.setKind(kind)
  }

  function handleAmbientVol(val: number) {
    setAmbientVol(val)
    ambientAudio.setVolume(val / 100)
  }

  async function handleSaveCheckin(e: React.FormEvent) {
    e.preventDefault()
    if (!lastFinishedId) return
    await saveCheckin(
      lastFinishedId,
      checkinRating,
      checkinNote,
      checkinCompleteTask && lastFinishedTask ? lastFinishedTask.id : undefined,
    )
    setCheckinNote('')
    setCheckinRating('focused')
    setCheckinCompleteTask(false)
  }

  async function handleManualSubmit(e: React.FormEvent) {
    e.preventDefault()
    const range = computeRange(today, manualStart, manualEnd)
    if (!range) return
    await addManualSession({
      startedAt: range.startedAt,
      durationSec: range.durationSec,
      label: manualLabel,
      topicId: manualTopic || filter || state.topicId || undefined,
      rating: manualRating || undefined,
    })
    setManualLabel('')
    setManualRating('')
    setShowManual(false)
  }

  function openManualForm() {
    if (!showManual) {
      const nowMs = Date.now()
      setManualEnd(toHHMM(nowMs))
      setManualStart(toHHMM(nowMs - state.pomodoroMin * 60_000))
    }
    setShowManual((v) => !v)
  }

  function repeatSession(label: string, topicId?: string) {
    update({
      label,
      topicId: topicId ?? '',
      mode: state.mode === 'break' ? 'pomodoro' : state.mode,
    })
  }

  // Estatísticas da meta diária
  const todaySec = (sessions ?? []).reduce((acc, s) => acc + s.durationSec, 0)
  const liveFocusSec = state.status !== 'idle' && state.mode !== 'break' ? Math.floor(elapsed) : 0
  const totalTodaySec = todaySec + liveFocusSec
  const goalSec = Math.max(1, state.dailyGoalMin) * 60
  const goalPct = Math.min(100, Math.round((totalTodaySec / goalSec) * 100))

  // Anel circular SVG
  const display = remaining !== null ? remaining : elapsed
  const totalTargetSec = Math.max(1, (state.mode === 'break' ? state.breakMin : state.pomodoroMin) * 60 + (state.extraSec || 0))
  const ringProgress =
    remaining !== null
      ? Math.max(0, Math.min(1, 1 - remaining / totalTargetSec))
      : state.status !== 'idle'
        ? (elapsed % 60) / 60
        : 0

  const R = 74
  const C = 2 * Math.PI * R
  const dashOffset = C * (1 - ringProgress)
  const isBreak = state.mode === 'break'

  const cycleDots = Array.from({ length: Math.max(1, state.cyclesTarget) }, (_, i) => i < state.cycleCount)

  return (
    <div className="focus-win">
      {/* Barra de meta diária no topo */}
      <div className="focus-goal-bar">
        <div className="focus-goal-head">
          <span className="small muted">
            Hoje: <strong style={{ color: 'var(--text)' }}>{formatMinutes(totalTodaySec)}</strong> /{' '}
            {editingGoal ? (
              <form
                style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                onSubmit={(e) => {
                  e.preventDefault()
                  const v = Math.max(15, Math.min(720, Number(goalDraft) || 120))
                  update({ dailyGoalMin: v })
                  setEditingGoal(false)
                }}
              >
                <input
                  autoFocus
                  type="number"
                  min={15}
                  max={720}
                  value={goalDraft}
                  onChange={(e) => setGoalDraft(e.target.value)}
                  onBlur={() => setEditingGoal(false)}
                  style={{ width: 54, padding: '1px 5px', fontSize: 11 }}
                />
                <span>min</span>
              </form>
            ) : (
              <button
                type="button"
                className="focus-goal-edit"
                title="Clique para alterar sua meta diária de foco"
                onClick={() => {
                  setGoalDraft(String(state.dailyGoalMin))
                  setEditingGoal(true)
                }}
              >
                {formatMinutes(goalSec)}
              </button>
            )}
          </span>
          <span className={`small ${goalPct >= 100 ? 'focus-goal-done' : 'muted'}`}>{goalPct}%</span>
        </div>
        <div className="focus-goal-track">
          <div className={`focus-goal-fill ${goalPct >= 100 ? 'done' : ''}`} style={{ width: `${goalPct}%` }} />
        </div>
      </div>

      {/* Abas de modo + Som Ambiente + Configurações do ciclo */}
      <div className="row between" style={{ gap: 6, flexShrink: 0 }}>
        <div className="focus-tabs" role="tablist">
          {(
            [
              { id: 'pomodoro', label: 'Pomodoro' },
              { id: 'stopwatch', label: 'Cronômetro' },
              { id: 'break', label: 'Pausa' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={state.mode === tab.id}
              disabled={!idle && state.mode !== tab.id}
              className={`focus-tab ${state.mode === tab.id ? 'active' : ''} ${tab.id === 'break' ? 'break' : ''}`}
              onClick={() => update({ mode: tab.id })}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="row tight">
          <button
            type="button"
            className={`chip yt-bar-btn ${ambientKind !== 'off' || showAmbient ? 'active' : ''}`}
            onClick={() => {
              setShowAmbient((v) => !v)
              setShowSettings(false)
            }}
            title="Som ambiente offline (Chuva, Ruído Marrom, Ruído Rosa)"
          >
            <IconVolumeHigh size={14} />
            {ambientKind !== 'off' && (
              <span>{AMBIENT_OPTIONS.find((a) => a.id === ambientKind)?.label.split(' ')[0]}</span>
            )}
          </button>
          <button
            type="button"
            className={`chip yt-bar-btn ${showSettings ? 'active' : ''}`}
            onClick={() => {
              setShowSettings((v) => !v)
              setShowAmbient(false)
            }}
            title="Configurações do ciclo Pomodoro"
          >
            <IconSettings size={14} />
          </button>
        </div>
      </div>

      {/* Painel de Som Ambiente offline */}
      {showAmbient && (
        <div className="focus-panel">
          <div className="row between">
            <strong className="small">Som ambiente (offline)</strong>
            <button type="button" className="yt-mini-icon" onClick={() => setShowAmbient(false)} title="Fechar">
              <IconClose size={13} />
            </button>
          </div>
          <div className="row tight" style={{ flexWrap: 'wrap' }}>
            {AMBIENT_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`chip yt-cat-pill ${ambientKind === opt.id ? 'active' : ''}`}
                onClick={() => handleAmbientChange(opt.id)}
              >
                {opt.label}
              </button>
            ))}
          </div>
          {ambientKind !== 'off' && (
            <div className="row tight">
              <span className="small muted">Volume</span>
              <input
                type="range"
                min={5}
                max={100}
                value={ambientVol}
                onChange={(e) => handleAmbientVol(Number(e.target.value))}
                style={{ flex: 1, accentColor: 'var(--accent)', padding: 0, border: 0 }}
              />
              <span className="small muted" style={{ width: 32, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                {ambientVol}%
              </span>
            </div>
          )}
        </div>
      )}

      {/* Painel de Configurações do Ciclo Pomodoro */}
      {showSettings && (
        <div className="focus-panel">
          <div className="row between">
            <strong className="small">Ciclo Pomodoro</strong>
            <button type="button" className="yt-mini-icon" onClick={() => setShowSettings(false)} title="Fechar">
              <IconClose size={13} />
            </button>
          </div>
          <div className="focus-set-grid">
            <label className="focus-set-field">
              <span className="small muted">Pausa curta (min)</span>
              <input
                type="number"
                min={1}
                max={30}
                value={state.shortBreakMin}
                onChange={(e) => {
                  const v = Math.max(1, Number(e.target.value) || 5)
                  update({ shortBreakMin: v, ...(state.mode === 'break' && idle ? { breakMin: v } : {}) })
                }}
              />
            </label>
            <label className="focus-set-field">
              <span className="small muted">Pausa longa (min)</span>
              <input
                type="number"
                min={5}
                max={60}
                value={state.longBreakMin}
                onChange={(e) => update({ longBreakMin: Math.max(5, Number(e.target.value) || 15) })}
              />
            </label>
            <label className="focus-set-field">
              <span className="small muted">Blocos até longa</span>
              <input
                type="number"
                min={2}
                max={8}
                value={state.cyclesTarget}
                onChange={(e) => update({ cyclesTarget: Math.max(2, Math.min(8, Number(e.target.value) || 4)) })}
              />
            </label>
          </div>
          <div className="row between" style={{ flexWrap: 'wrap', gap: 6 }}>
            <label className="row tight small muted">
              <input
                type="checkbox"
                checked={state.autoStartBreak}
                onChange={(e) => update({ autoStartBreak: e.target.checked })}
              />
              Auto-iniciar pausa
            </label>
            <label className="row tight small muted">
              <input
                type="checkbox"
                checked={state.autoStartFocus}
                onChange={(e) => update({ autoStartFocus: e.target.checked })}
              />
              Auto-iniciar foco
            </label>
            <label className="row tight small muted">
              <input
                type="checkbox"
                checked={state.pauseAmbientOnBreak}
                onChange={(e) => update({ pauseAmbientOnBreak: e.target.checked })}
              />
              Pausar som na pausa
            </label>
            <label
              className="row tight small muted"
              title="Dá play no YouTube ao focar, pausa no intervalo e carrega a playlist do tópico"
            >
              <input
                type="checkbox"
                checked={state.syncYouTube}
                onChange={(e) => update({ syncYouTube: e.target.checked })}
              />
              Sincronizar YouTube
            </label>
            {state.cycleCount > 0 && (
              <button type="button" className="chip yt-cat-pill" onClick={resetCycle}>
                Zerar ciclo
              </button>
            )}
          </div>
        </div>
      )}

      {/* Anel Circular SVG + Relógio + Bolinhas do Ciclo */}
      <div className="focus-ring-area">
        <div className={`focus-ring-wrap ${state.status} ${isBreak ? 'is-break' : ''}`}>
          <svg viewBox="0 0 172 172" className="focus-ring-svg" aria-hidden="true">
            <circle cx="86" cy="86" r={R} className="focus-ring-track" />
            <circle
              cx="86"
              cy="86"
              r={R}
              className="focus-ring-fill"
              strokeDasharray={C}
              strokeDashoffset={dashOffset}
            />
          </svg>
          <div className="focus-ring-center">
            <span className="focus-mode-tag">
              {isBreak
                ? state.cycleCount >= state.cyclesTarget
                  ? 'Pausa longa'
                  : 'Pausa curta'
                : state.mode === 'pomodoro'
                  ? 'Foco'
                  : 'Cronômetro'}
            </span>
            <div className={`focus-clock ${state.status}`}>{formatDuration(display)}</div>
            {state.mode !== 'stopwatch' && (
              <div className="focus-cycle-dots" title={`Ciclo ${state.cycleCount} de ${state.cyclesTarget}`}>
                {cycleDots.map((filled, idx) => (
                  <span key={idx} className={`focus-dot ${filled ? 'filled' : ''}`} />
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Presets de 1 clique + campo customizado (quando parado) */}
        {idle && state.mode !== 'stopwatch' && (
          <div className="focus-presets">
            {(isBreak ? BREAK_PRESETS : POMO_PRESETS).map((m) => {
              const active = (isBreak ? state.breakMin : state.pomodoroMin) === m
              return (
                <button
                  key={m}
                  type="button"
                  className={`chip yt-cat-pill ${active ? 'active' : ''}`}
                  onClick={() => update(isBreak ? { breakMin: m } : { pomodoroMin: m })}
                >
                  {m}m
                </button>
              )
            })}
            <label className="focus-custom-min" title="Duração personalizada em minutos">
              <input
                type="number"
                min={1}
                max={isBreak ? 60 : 180}
                value={isBreak ? state.breakMin : state.pomodoroMin}
                onChange={(e) => {
                  const v = Math.max(1, Number(e.target.value) || (isBreak ? 5 : 25))
                  update(isBreak ? { breakMin: v } : { pomodoroMin: v })
                }}
              />
              <span>m</span>
            </label>
          </div>
        )}

        {/* Botões principais de controle */}
        <div className="row center" style={{ gap: 8 }}>
          {state.status !== 'running' ? (
            <button type="button" className="primary focus-main-btn" onClick={onStart}>
              <IconPlay size={14} />
              <span>{idle ? (isBreak ? 'Iniciar pausa' : 'Iniciar foco') : 'Continuar'}</span>
            </button>
          ) : (
            <button type="button" className="focus-main-btn" onClick={pause}>
              <IconPause size={14} />
              <span>Pausar</span>
            </button>
          )}
          {!idle && (
            <>
              {state.mode !== 'stopwatch' && (
                <button
                  type="button"
                  className="chip"
                  onClick={() => extend(5)}
                  title="Adicionar 5 minutos ao bloco atual"
                >
                  +5m
                </button>
              )}
              <button type="button" onClick={() => void finish()}>
                {isBreak ? 'Encerrar pausa' : 'Finalizar'}
              </button>
              <button type="button" className="ghost" onClick={discard} title="Descartar sem salvar">
                Descartar
              </button>
            </>
          )}
        </div>
      </div>

      {/* Check-in rápido pós-sessão (não bloqueante) */}
      {lastFinishedId && (
        <form className="focus-checkin" onSubmit={handleSaveCheckin}>
          <div className="row between">
            <strong className="small">Como foi essa sessão?</strong>
            <button type="button" className="yt-mini-icon" onClick={dismissCheckin} title="Pular check-in">
              <IconClose size={13} />
            </button>
          </div>
          <div className="row tight">
            {RATINGS.map((r) => (
              <button
                key={r.id}
                type="button"
                className={`chip yt-cat-pill ${checkinRating === r.id ? 'active' : ''}`}
                onClick={() => setCheckinRating(r.id)}
              >
                {r.emoji} {r.label}
              </button>
            ))}
          </div>
          {lastFinishedTask && (
            <label className="check-row small" style={{ marginTop: 2 }}>
              <input
                type="checkbox"
                checked={checkinCompleteTask}
                onChange={(e) => setCheckinCompleteTask(e.target.checked)}
              />
              <span>
                Marcar <strong>“{lastFinishedTask.text}”</strong> como concluída (×)
              </span>
            </label>
          )}
          <div className="row tight">
            <input
              placeholder="Nota curta opcional (ex.: terminei cap. 3)…"
              value={checkinNote}
              onChange={(e) => setCheckinNote(e.target.value)}
            />
            <button type="submit" className="primary">
              Salvar
            </button>
          </div>
        </form>
      )}

      {/* Tópico, descrição e vínculo com tarefa do Diário */}
      <div className="stack" style={{ gap: 6 }}>
        <div className="row tight">
          <TopicSelect value={state.topicId} onChange={(v) => update({ topicId: v })} />
          <input
            placeholder={isBreak ? 'Pausa para descanso…' : 'No que você vai focar?'}
            value={state.label}
            onChange={(e) => update({ label: e.target.value })}
          />
        </div>

        {!isBreak && openTasks && openTasks.length > 0 && (
          <div className="row tight">
            <select
              value={state.taskId}
              onChange={(e) => pickTask(e.target.value)}
              style={{ flex: 1, minWidth: 0 }}
              title="Vincular a uma tarefa aberta do Diário de hoje"
            >
              <option value="">Vincular a uma tarefa de hoje (opcional)…</option>
              {openTasks.map((t) => (
                <option key={t.id} value={t.id}>
                  • {t.text}
                </option>
              ))}
            </select>
            {state.taskId && (
              <label className="row tight small muted" title="Marca a tarefa como concluída no Diário ao salvar">
                <input
                  type="checkbox"
                  checked={state.completeTaskOnFinish}
                  onChange={(e) => update({ completeTaskOnFinish: e.target.checked })}
                />
                Concluir
              </label>
            )}
          </div>
        )}
      </div>

      {/* Histórico de hoje + Registro manual */}
      <section className="focus-history">
        <div className="row between" style={{ marginBottom: 6 }}>
          <h4 style={{ margin: 0 }}>
            Sessões de hoje {sessions && sessions.length > 0 ? `(${sessions.length})` : ''}
          </h4>
          <button
            type="button"
            className={`chip yt-cat-pill ${showManual ? 'active' : ''}`}
            onClick={openManualForm}
            title="Registrar manualmente um bloco de foco com horário de início e término"
          >
            <IconPlus size={12} /> Manual
          </button>
        </div>

        {showManual && (() => {
          const previewRange = computeRange(today, manualStart, manualEnd)
          return (
            <form className="focus-panel" style={{ marginBottom: 8 }} onSubmit={handleManualSubmit}>
              <div className="row tight" style={{ flexWrap: 'wrap' }}>
                <label className="row tight small muted">
                  Início
                  <input
                    type="time"
                    value={manualStart}
                    onChange={(e) => setManualStart(e.target.value)}
                    style={{ width: 92, padding: '3px 6px' }}
                  />
                </label>
                <label className="row tight small muted">
                  Término
                  <input
                    type="time"
                    value={manualEnd}
                    onChange={(e) => setManualEnd(e.target.value)}
                    style={{ width: 92, padding: '3px 6px' }}
                  />
                </label>
                {previewRange && (
                  <span className="focus-sess-dur">{formatMinutes(previewRange.durationSec)}</span>
                )}
              </div>
              <div className="row tight">
                <input
                  autoFocus
                  placeholder="O que você fez?"
                  value={manualLabel}
                  onChange={(e) => setManualLabel(e.target.value)}
                />
                <TopicSelect value={manualTopic || filter || state.topicId} onChange={setManualTopic} />
              </div>
              <div className="row between" style={{ flexWrap: 'wrap', gap: 6 }}>
                <div className="row tight">
                  {RATINGS.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      className={`chip yt-cat-pill ${manualRating === r.id ? 'active' : ''}`}
                      onClick={() => setManualRating((cur) => (cur === r.id ? '' : r.id))}
                    >
                      {r.emoji} {r.label}
                    </button>
                  ))}
                </div>
                <div className="row tight">
                  <button type="button" className="ghost" onClick={() => setShowManual(false)}>
                    Cancelar
                  </button>
                  <button type="submit" className="primary" disabled={!previewRange}>
                    Registrar
                  </button>
                </div>
              </div>
            </form>
          )
        })()}

        <ul className="plain focus-sessions">
          {sessions?.map((s) => {
            const rInfo = RATINGS.find((r) => r.id === s.rating)
            if (editingId === s.id) {
              return (
                <li key={s.id} style={{ padding: 0 }}>
                  <SessionInlineEdit
                    session={s}
                    onSave={async (patch) => {
                      await db.focusSessions.update(s.id, patch)
                      setEditingId(null)
                    }}
                    onCancel={() => setEditingId(null)}
                  />
                </li>
              )
            }
            return (
              <li key={s.id}>
                <span className="focus-sess-time">{formatTimeRange(s.startedAt, s.durationSec)}</span>
                <span className="focus-sess-dur">{formatMinutes(s.durationSec)}</span>
                <div className="focus-sess-main">
                  <span className="yt-title">
                    {rInfo ? `${rInfo.emoji} ` : ''}
                    {s.label || 'Sem descrição'}
                  </span>
                  {s.note && <small className="muted yt-title">{s.note}</small>}
                </div>
                <TopicTag topic={s.topicId ? byId.get(s.topicId) : undefined} />
                <span className="focus-sess-actions">
                  <button
                    type="button"
                    className="icon-btn ghost"
                    title="Editar horário e detalhes"
                    onClick={() => setEditingId(s.id)}
                  >
                    ✎
                  </button>
                  <button
                    type="button"
                    className="icon-btn ghost"
                    title="Repetir esta sessão"
                    onClick={() => repeatSession(s.label, s.topicId)}
                  >
                    ↻
                  </button>
                  <button
                    type="button"
                    className="icon-btn ghost"
                    title="Excluir sessão"
                    onClick={() => void db.focusSessions.delete(s.id)}
                  >
                    ✕
                  </button>
                </span>
              </li>
            )
          })}
        </ul>
        {sessions?.length === 0 && (
          <p className="muted small" style={{ margin: '4px 0' }}>
            {filter ? 'Nenhuma sessão deste tópico hoje.' : 'Nenhuma sessão registrada ainda hoje.'}
          </p>
        )}
      </section>
    </div>
  )
}

function SessionInlineEdit({
  session,
  onSave,
  onCancel,
}: {
  session: FocusSession
  onSave: (patch: Partial<FocusSession>) => Promise<void>
  onCancel: () => void
}) {
  const [startHHMM, setStartHHMM] = useState(() => toHHMM(session.startedAt))
  const [endHHMM, setEndHHMM] = useState(() => toHHMM(session.startedAt + session.durationSec * 1000))
  const [label, setLabel] = useState(session.label)
  const [topicId, setTopicId] = useState(session.topicId ?? '')
  const [rating, setRating] = useState<FocusRating | ''>(session.rating ?? '')
  const [note, setNote] = useState(session.note ?? '')

  const range = computeRange(session.date, startHHMM, endHHMM)

  return (
    <form
      className="focus-panel"
      style={{ width: '100%' }}
      onSubmit={(e) => {
        e.preventDefault()
        if (!range) return
        void onSave({
          startedAt: range.startedAt,
          durationSec: range.durationSec,
          label: label.trim(),
          topicId: topicId || undefined,
          rating: rating || undefined,
          note: note.trim() || undefined,
        })
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onCancel()
      }}
    >
      <div className="row tight" style={{ flexWrap: 'wrap' }}>
        <label className="row tight small muted">
          Início
          <input
            type="time"
            value={startHHMM}
            onChange={(e) => setStartHHMM(e.target.value)}
            style={{ width: 92, padding: '3px 6px' }}
          />
        </label>
        <label className="row tight small muted">
          Término
          <input
            type="time"
            value={endHHMM}
            onChange={(e) => setEndHHMM(e.target.value)}
            style={{ width: 92, padding: '3px 6px' }}
          />
        </label>
        {range && <span className="focus-sess-dur">{formatMinutes(range.durationSec)}</span>}
      </div>
      <div className="row tight">
        <input
          autoFocus
          value={label}
          placeholder="Descrição da sessão…"
          onChange={(e) => setLabel(e.target.value)}
        />
        <TopicSelect value={topicId} onChange={setTopicId} />
      </div>
      <input
        value={note}
        placeholder="Nota opcional…"
        onChange={(e) => setNote(e.target.value)}
      />
      <div className="row between" style={{ flexWrap: 'wrap', gap: 6 }}>
        <div className="row tight">
          {RATINGS.map((r) => (
            <button
              key={r.id}
              type="button"
              className={`chip yt-cat-pill ${rating === r.id ? 'active' : ''}`}
              onClick={() => setRating((cur) => (cur === r.id ? '' : r.id))}
            >
              {r.emoji} {r.label}
            </button>
          ))}
        </div>
        <div className="row tight">
          <button type="button" className="ghost" onClick={onCancel}>
            Cancelar
          </button>
          <button type="submit" className="primary" disabled={!range}>
            Salvar
          </button>
        </div>
      </div>
    </form>
  )
}
