import { db, type Bullet, type Habit } from '../db/db'
import { addDays, toISODate, uid } from './date'

/** Arredonda para evitar ruído de ponto flutuante (ex.: 0.1 + 0.2 = 0.30000000000000004). */
export const roundQty = (n: number) => Math.round(n * 1000) / 1000

/** Formata quantidade limpa em pt-BR (ex.: 0.5 → "0,5", 2 → "2", 0.25 → "0,25"). */
export function formatQty(n: number): string {
  const r = roundQty(n)
  return Number.isInteger(r) ? String(r) : String(r).replace('.', ',')
}

/** Interpreta número decimal ("0,5", "0.25") ou fração ("1/2", "1/4"). */
export function parseQty(input: string): number | null {
  const s = input.trim().replace(',', '.')
  if (!s) return null
  const frac = s.match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/)
  if (frac) {
    const num = Number(frac[1])
    const den = Number(frac[2])
    if (den > 0 && Number.isFinite(num / den)) return roundQty(num / den)
    return null
  }
  const n = Number(s)
  return Number.isFinite(n) && n > 0 ? roundQty(n) : null
}

/** Valor a partir do qual o dia conta como concluído (usa `dailyMin` se definido, senão `dailyGoal`). */
export function habitCompletionTarget(h?: Habit): number {
  const goal = Math.max(0.01, roundQty(h?.dailyGoal ?? 1))
  if (h?.dailyMin && h.dailyMin > 0 && h.dailyMin < goal) {
    return roundQty(h.dailyMin)
  }
  return goal
}

export function isHabitDayDone(h: Habit | undefined, value: number): boolean {
  return roundQty(value) >= habitCompletionTarget(h) - 1e-6
}

/**
 * Marca ou avança o check-in de um hábito numa data (padrão TickTick):
 * - Não permite marcar datas futuras (`date > today`).
 * - Suporta metas e passos fracionários (ex.: meta 2L com passo 0,5L ou 0,25L)
 *   e meta com valor mínimo (`dailyMin`: conclui ao atingir o mínimo, mas
 *   permite continuar clicando até a meta ideal `dailyGoal`).
 * - Quando o dia já atingiu a meta ideal (`dailyGoal`), pede confirmação antes de zerar.
 */
export async function toggleHabit(habitId: string, date: string, habit?: Habit) {
  const today = toISODate()
  if (date > today) return

  const h = habit ?? (await db.habits.get(habitId))
  const goal = Math.max(0.01, roundQty(h?.dailyGoal ?? 1))
  const step = Math.max(0.01, Math.min(goal, roundQty(h?.dailyStep ?? 1)))

  const existing = await db.habitLogs.where('[habitId+date]').equals([habitId, date]).first()
  const curVal = existing ? roundQty(existing.value ?? goal) : 0

  if (curVal >= goal - 1e-6) {
    const dayBr = `${date.slice(8, 10)}/${date.slice(5, 7)}`
    const unit = h?.unit || 'Contagem'
    const msg =
      goal > 1 || step < goal
        ? `Desmarcar "${h?.name ?? 'hábito'}" em ${dayBr}? Isso vai zerar ${formatQty(curVal)} ${unit}.`
        : `Desmarcar "${h?.name ?? 'hábito'}" em ${dayBr}?`
    if (!confirm(msg)) return
    if (existing) await db.habitLogs.delete(existing.id)
    return
  }

  const nextVal = Math.min(goal, roundQty(curVal + step))
  let note = existing?.note
  if (nextVal >= goal - 1e-6 && h?.recordEnable) {
    const input = prompt(`Registro de check-in para "${h.name}":`, note ?? '')
    if (input !== null && input.trim()) note = input.trim()
  }

  if (existing) {
    await db.habitLogs.update(existing.id, { value: nextVal, ...(note ? { note } : {}) })
  } else {
    await db.habitLogs.add({ id: uid(), habitId, date, value: nextVal, ...(note ? { note } : {}) })
  }
}

/** Sequência atual de dias seguidos concluídos (conta a partir de hoje ou de ontem). */
export function streak(doneDates: Set<string>, today = toISODate()): number {
  let d = doneDates.has(today) ? today : addDays(today, -1)
  let n = 0
  while (doneDates.has(d)) {
    n++
    d = addDays(d, -1)
  }
  return n
}

/** Melhor sequência histórica (recorde de dias seguidos concluídos, padrão TickTick). */
export function maxStreak(doneDates: Set<string>): number {
  if (doneDates.size === 0) return 0
  const sorted = [...doneDates].sort()
  let best = 1
  let cur = 1
  for (let i = 1; i < sorted.length; i++) {
    if (addDays(sorted[i - 1], 1) === sorted[i]) {
      cur++
      if (cur > best) best = cur
    } else if (sorted[i] !== sorted[i - 1]) {
      cur = 1
    }
  }
  return best
}

/** Migra (>) ou agenda (<) uma tarefa para outra data, preservando signifier e subtarefas. */
export async function migrateBullet(b: Bullet, toDate: string): Promise<string> {
  const copyId = uid()
  await db.transaction('rw', db.bullets, async () => {
    await db.bullets.update(b.id, { status: 'migrated', scheduledTo: toDate, migratedToId: copyId })
    // A cópia é um item novo: não leva o vínculo com o Google Agenda nem metadados de migração.
    const { gcalId: _id, gcalDirty: _dirty, scheduledTo: _sched, migratedToId: _copy, ...rest } = b
    await db.bullets.add({
      ...rest,
      id: copyId,
      date: toDate,
      status: 'open',
      createdAt: Date.now(),
      subtasks: b.subtasks?.map((st) => ({ ...st, id: uid() })),
    })
  })
  return copyId
}

/** Desfaz uma migração/agendamento: reabre a tarefa no dia original e remove a cópia no dia destino. */
export async function undoMigrateBullet(b: Bullet) {
  await db.transaction('rw', db.bullets, async () => {
    await db.bullets.update(b.id, { status: 'open', scheduledTo: undefined, migratedToId: undefined })
    if (b.migratedToId) {
      await db.bullets.delete(b.migratedToId)
    } else if (b.scheduledTo) {
      const dup = (await db.bullets.where('date').equals(b.scheduledTo).toArray()).find(
        (x) => x.type === 'task' && x.status === 'open' && x.text === b.text,
      )
      if (dup) await db.bullets.delete(dup.id)
    }
  })
}
