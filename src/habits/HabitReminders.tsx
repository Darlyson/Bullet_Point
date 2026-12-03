import { useEffect } from 'react'
import { db } from '../db/db'
import { formatQty, isHabitDayDone } from '../lib/actions'
import { toISODate } from '../lib/date'

const FIRED_KEY = 'bp-habit-reminders-fired'

function loadFired(): Record<string, true> {
  try {
    return JSON.parse(sessionStorage.getItem(FIRED_KEY) ?? '{}') as Record<string, true>
  } catch {
    return {}
  }
}

function markFired(key: string) {
  const map = loadFired()
  map[key] = true
  sessionStorage.setItem(FIRED_KEY, JSON.stringify(map))
}

function reminderBeep() {
  try {
    const ctx = new AudioContext()
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.frequency.value = 660
    gain.gain.setValueAtTime(0.12, ctx.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.5)
    osc.connect(gain).connect(ctx.destination)
    osc.start()
    osc.stop(ctx.currentTime + 0.5)
  } catch {
    /* sem áudio disponível */
  }
}

/**
 * Monitora os horários de lembrete dos hábitos ativos (a cada 20 s) e dispara
 * uma notificação do sistema quando chega a hora de um hábito ainda não concluído hoje.
 */
export default function HabitReminders() {
  useEffect(() => {
    async function check() {
      const now = new Date()
      const today = toISODate(now)
      const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
      const habits = (await db.habits.toArray()).filter(
        (h) => !h.archived && h.reminders && h.reminders.includes(hhmm) && (!h.startDate || h.startDate <= today),
      )
      if (habits.length === 0) return

      const fired = loadFired()
      for (const h of habits) {
        const key = `${h.id}:${today}:${hhmm}`
        if (fired[key]) continue

        const log = await db.habitLogs.where('[habitId+date]').equals([h.id, today]).first()
        const val = log ? (log.value ?? h.dailyGoal ?? 1) : 0
        if (isHabitDayDone(h, val)) {
          markFired(key)
          continue
        }

        markFired(key)
        reminderBeep()
        if ('Notification' in window && Notification.permission === 'granted') {
          const goal = h.dailyGoal ?? 1
          const progress = goal > 1 ? ` (${formatQty(val)}/${formatQty(goal)} ${h.unit || 'Contagem'})` : ''
          new Notification(`${h.icon || '🔔'} Lembrete: ${h.name}`, {
            body: `Hora do seu hábito de hoje${progress}.`,
          })
        }
      }
    }

    void check()
    const timer = setInterval(() => void check(), 20_000)
    return () => clearInterval(timer)
  }, [])

  return null
}
