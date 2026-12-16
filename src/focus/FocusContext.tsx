import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { db, type FocusRating } from '../db/db'
import { emitYouTubeControl, toISODate, uid } from '../lib/date'
import { roundQty } from '../lib/actions'
import { getDefaultYouTubeUrl } from '../lib/youtube'
import { ambientAudio } from './ambientAudio'

/**
 * Estado global do foco. Fica fora das janelas para que o cronômetro
 * continue rodando mesmo se você fechar/mover a janela, e para que a
 * janela do YouTube e a de Foco compartilhem o mesmo vídeo, tópico e tarefa.
 */
export interface FocusState {
  status: 'idle' | 'running' | 'paused'
  sessionStart: number | null
  runStart: number | null
  accumulated: number
  mode: 'stopwatch' | 'pomodoro' | 'break'
  pomodoroMin: number
  breakMin: number
  extraSec: number
  shortBreakMin: number
  longBreakMin: number
  cyclesTarget: number
  cycleCount: number
  autoStartBreak: boolean
  autoStartFocus: boolean
  pauseAmbientOnBreak: boolean
  syncYouTube: boolean
  dailyGoalMin: number
  topicId: string
  taskId: string
  completeTaskOnFinish: boolean
  label: string
  youtubeUrl: string
}

const INITIAL: FocusState = {
  status: 'idle',
  sessionStart: null,
  runStart: null,
  accumulated: 0,
  mode: 'pomodoro',
  pomodoroMin: 25,
  breakMin: 5,
  extraSec: 0,
  shortBreakMin: 5,
  longBreakMin: 15,
  cyclesTarget: 4,
  cycleCount: 0,
  autoStartBreak: false,
  autoStartFocus: false,
  pauseAmbientOnBreak: true,
  syncYouTube: true,
  dailyGoalMin: 120,
  topicId: '',
  taskId: '',
  completeTaskOnFinish: false,
  label: '',
  youtubeUrl: '',
}

const STORAGE_KEY = 'bp-focus'
const MIN_SAVE_SEC = 10

interface ManualSessionInput {
  minutes?: number
  startedAt?: number
  durationSec?: number
  label: string
  topicId?: string
  rating?: FocusRating
  note?: string
}

interface FocusApi {
  state: FocusState
  elapsed: number
  /** Segundos restantes no pomodoro ou pausa (null no modo cronômetro) */
  remaining: number | null
  /** ID da última sessão concluída aguardando check-in opcional */
  lastFinishedId: string | null
  /** Tarefa vinculada (ainda aberta) da última sessão concluída para oferecer conclusão no check-in */
  lastFinishedTask: { id: string; text: string } | null
  update: (patch: Partial<FocusState>) => void
  start: () => void
  pause: () => void
  finish: (opts?: { fromTimer?: boolean }) => Promise<void>
  discard: () => void
  extend: (minutes: number) => void
  resetCycle: () => void
  dismissCheckin: () => void
  saveCheckin: (id: string, rating: FocusRating, note?: string, completeTaskId?: string) => Promise<void>
  addManualSession: (input: ManualSessionInput) => Promise<void>
}

const FocusCtx = createContext<FocusApi | null>(null)

function load(): FocusState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    const parsed = raw ? { ...INITIAL, ...JSON.parse(raw) } : { ...INITIAL }
    if (!parsed.youtubeUrl) parsed.youtubeUrl = getDefaultYouTubeUrl()
    return parsed
  } catch {
    return { ...INITIAL, youtubeUrl: getDefaultYouTubeUrl() }
  }
}

function beep(isBreakDone = false) {
  try {
    const ctx = new AudioContext()
    const notes = isBreakDone ? [660, 880] : [880, 1100]
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      const t0 = ctx.currentTime + i * 0.22
      osc.type = 'sine'
      osc.frequency.value = freq
      gain.gain.setValueAtTime(0.18, t0)
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.55)
      osc.connect(gain).connect(ctx.destination)
      osc.start(t0)
      osc.stop(t0 + 0.56)
    })
  } catch {
    /* sem áudio disponível */
  }
}

export function FocusProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<FocusState>(load)
  const [now, setNow] = useState(() => Date.now())
  const [lastFinishedId, setLastFinishedId] = useState<string | null>(null)
  const [lastFinishedTask, setLastFinishedTask] = useState<{ id: string; text: string } | null>(null)
  const finishing = useRef(false)

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  }, [state])

  useEffect(() => {
    if (state.status !== 'running') return
    const t = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(t)
  }, [state.status])

  const elapsed =
    state.accumulated + (state.status === 'running' && state.runStart ? (now - state.runStart) / 1000 : 0)
  const targetMin = state.mode === 'break' ? state.breakMin : state.pomodoroMin
  const target = targetMin * 60 + (state.extraSec || 0)
  const remaining = state.mode === 'pomodoro' || state.mode === 'break' ? Math.max(0, target - elapsed) : null

  // Pausa suavemente o som ambiente quando entra em pausa (se habilitado)
  useEffect(() => {
    ambientAudio.setPaused(Boolean(state.pauseAmbientOnBreak && state.mode === 'break'))
  }, [state.pauseAmbientOnBreak, state.mode])

  // Sincronização Foco ↔ YouTube: dá play no foco, pausa na pausa e carrega playlist do tópico
  const prevYtSyncRef = useRef<string>('')
  useEffect(() => {
    if (!state.syncYouTube) return
    const key = `${state.status}:${state.mode}:${state.topicId}`
    if (key === prevYtSyncRef.current) return
    prevYtSyncRef.current = key

    if (state.status === 'running' && state.mode !== 'break') {
      if (state.topicId) {
        void db.youtubeTracks
          .where('topicId')
          .equals(state.topicId)
          .first()
          .then((track) => {
            if (track && track.url !== state.youtubeUrl) {
              setState((s) => ({ ...s, youtubeUrl: track.url }))
            }
            window.setTimeout(() => emitYouTubeControl('play'), 120)
          })
      } else {
        emitYouTubeControl('play')
      }
    } else if (state.mode === 'break' || state.status === 'paused') {
      emitYouTubeControl('pause')
    }
  }, [state.syncYouTube, state.status, state.mode, state.topicId, state.youtubeUrl])

  const update = useCallback((patch: Partial<FocusState>) => setState((s) => ({ ...s, ...patch })), [])

  const start = useCallback(() => {
    const t = Date.now()
    setNow(t)
    setState((s) => ({
      ...s,
      status: 'running',
      runStart: t,
      sessionStart: s.sessionStart ?? t,
    }))
  }, [])

  const pause = useCallback(() => {
    setState((s) => {
      if (s.status !== 'running' || !s.runStart) return s
      return { ...s, status: 'paused', accumulated: s.accumulated + (Date.now() - s.runStart) / 1000, runStart: null }
    })
  }, [])

  const reset = (s: FocusState): FocusState => ({
    ...s,
    status: 'idle',
    sessionStart: null,
    runStart: null,
    accumulated: 0,
    extraSec: 0,
  })

  const finish = useCallback(
    async (opts?: { fromTimer?: boolean }) => {
      if (finishing.current) return
      finishing.current = true
      try {
        const s = state
        if (s.mode === 'break') {
          const shouldAuto = Boolean(opts?.fromTimer && s.autoStartFocus)
          const t = Date.now()
          if (shouldAuto) setNow(t)
          setState((prev) => ({
            ...reset(prev),
            mode: 'pomodoro',
            cycleCount: prev.cycleCount >= prev.cyclesTarget ? 0 : prev.cycleCount,
            ...(shouldAuto ? { status: 'running', runStart: t, sessionStart: t } : {}),
          }))
          return
        }

        const total = s.accumulated + (s.status === 'running' && s.runStart ? (Date.now() - s.runStart) / 1000 : 0)
        let savedId: string | null = null
        if (s.sessionStart && total >= MIN_SAVE_SEC) {
          savedId = uid()
          const sessionDate = toISODate(new Date(s.sessionStart))
          await db.focusSessions.add({
            id: savedId,
            topicId: s.topicId || undefined,
            label: s.label.trim(),
            youtubeUrl: s.youtubeUrl || undefined,
            startedAt: s.sessionStart,
            durationSec: Math.round(total),
            date: sessionDate,
          })
          setLastFinishedId(savedId)

          // Foco ↔ Hábitos: soma minutos automaticamente em hábitos ativos do mesmo tópico com unidade em Minutos
          const addedMin = Math.round(total / 60)
          if (s.topicId && addedMin >= 1) {
            const topicHabits = await db.habits.where('topicId').equals(s.topicId).toArray()
            const minuteHabits = topicHabits.filter((h) => !h.archived && h.unit && /min/i.test(h.unit))
            for (const h of minuteHabits) {
              const existing = await db.habitLogs.where('[habitId+date]').equals([h.id, sessionDate]).first()
              const goal = Math.max(1, roundQty(h.dailyGoal ?? 1))
              const curVal = existing ? roundQty(existing.value ?? goal) : 0
              const nextVal = roundQty(curVal + addedMin)
              if (existing) {
                await db.habitLogs.update(existing.id, { value: nextVal })
              } else {
                await db.habitLogs.add({ id: uid(), habitId: h.id, date: sessionDate, value: nextVal })
              }
            }
          }
        }
        if (s.taskId && s.completeTaskOnFinish) {
          await db.bullets.update(s.taskId, { status: 'done' })
          setLastFinishedTask(null)
        } else if (s.taskId && total >= 60) {
          const b = await db.bullets.get(s.taskId)
          if (b && b.status === 'open') {
            setLastFinishedTask({ id: b.id, text: b.text })
          } else {
            setLastFinishedTask(null)
          }
        } else {
          setLastFinishedTask(null)
        }

        // No modo Pomodoro: avança o ciclo e prepara pausa curta ou longa
        if (s.mode === 'pomodoro') {
          const nextCycle = s.cycleCount + 1
          const isLong = nextCycle >= s.cyclesTarget
          const nextBreakMin = isLong ? s.longBreakMin : s.shortBreakMin
          const shouldAutoBreak = Boolean(opts?.fromTimer && s.autoStartBreak)
          const t = Date.now()
          if (shouldAutoBreak) setNow(t)

          setState((prev) => ({
            ...reset(prev),
            mode: 'break',
            breakMin: nextBreakMin,
            cycleCount: nextCycle,
            taskId: s.completeTaskOnFinish ? '' : prev.taskId,
            ...(shouldAutoBreak ? { status: 'running', runStart: t, sessionStart: t } : {}),
          }))
        } else {
          setState((prev) => ({ ...reset(prev), taskId: s.completeTaskOnFinish ? '' : prev.taskId }))
        }
      } finally {
        finishing.current = false
      }
    },
    [state],
  )

  const discard = useCallback(() => setState(reset), [])
  const extend = useCallback(
    (minutes: number) => setState((s) => ({ ...s, extraSec: (s.extraSec || 0) + minutes * 60 })),
    [],
  )
  const resetCycle = useCallback(() => setState((s) => ({ ...s, cycleCount: 0 })), [])
  const dismissCheckin = useCallback(() => {
    setLastFinishedId(null)
    setLastFinishedTask(null)
  }, [])

  const saveCheckin = useCallback(
    async (id: string, rating: FocusRating, note?: string, completeTaskId?: string) => {
      await db.focusSessions.update(id, {
        rating,
        note: note?.trim() || undefined,
      })
      if (completeTaskId) {
        await db.bullets.update(completeTaskId, { status: 'done' })
        setState((prev) => (prev.taskId === completeTaskId ? { ...prev, taskId: '' } : prev))
      }
      setLastFinishedId(null)
      setLastFinishedTask(null)
    },
    [],
  )

  const addManualSession = useCallback(async (input: ManualSessionInput) => {
    const durSec =
      input.durationSec && input.durationSec >= 60
        ? Math.round(input.durationSec)
        : Math.max(1, Math.round(input.minutes ?? 25)) * 60
    const startedAt = input.startedAt ?? Date.now() - durSec * 1000
    await db.focusSessions.add({
      id: uid(),
      topicId: input.topicId || undefined,
      label: input.label.trim() || 'Sessão manual',
      startedAt,
      durationSec: durSec,
      date: toISODate(new Date(startedAt)),
      rating: input.rating,
      note: input.note?.trim() || undefined,
    })
  }, [])

  // Pomodoro ou Pausa terminou → salva, avisa e transita o ciclo.
  useEffect(() => {
    if (state.status === 'running' && remaining === 0) {
      const isBreak = state.mode === 'break'
      beep(isBreak)
      if ('Notification' in window && Notification.permission === 'granted') {
        if (isBreak) {
          new Notification('Pausa concluída!', { body: 'Hora de voltar ao foco.' })
        } else {
          const nextCycle = state.cycleCount + 1
          const isLong = nextCycle >= state.cyclesTarget
          new Notification(isLong ? 'Ciclo concluído! Pausa longa.' : 'Pomodoro concluído!', {
            body: state.label || (isLong ? `Descanse ${state.longBreakMin} min.` : `Pausa de ${state.shortBreakMin} min.`),
          })
        }
      }
      void finish({ fromTimer: true })
    }
  }, [remaining, state.status, state.mode, state.label, state.cycleCount, state.cyclesTarget, state.longBreakMin, state.shortBreakMin, finish])

  const api = useMemo(
    () => ({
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
    }),
    [state, elapsed, remaining, lastFinishedId, lastFinishedTask, update, start, pause, finish, discard, extend, resetCycle, dismissCheckin, saveCheckin, addManualSession],
  )
  return <FocusCtx.Provider value={api}>{children}</FocusCtx.Provider>
}

export function useFocus(): FocusApi {
  const ctx = useContext(FocusCtx)
  if (!ctx) throw new Error('useFocus precisa estar dentro de <FocusProvider>')
  return ctx
}
