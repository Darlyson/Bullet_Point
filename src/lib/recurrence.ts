import { addDays, parseISODate, toISODate } from './date'

export type RecurrenceFreq = 'daily' | 'weekly' | 'monthly' | 'yearly'
export type RecurrenceEndKind = 'never' | 'until' | 'count'

export interface RecurrenceRule {
  freq: RecurrenceFreq
  /** Repetir a cada N dias/semanas/meses/anos (mín. 1) */
  interval: number
  /** Dias da semana (0=Dom..6=Sáb) quando freq === 'weekly' */
  byWeekdays?: number[]
  endKind: RecurrenceEndKind
  /** Data limite YYYY-MM-DD quando endKind === 'until' */
  until?: string
  /** Quantidade de ocorrências quando endKind === 'count' */
  count?: number
}

const WEEKDAY_LONG = [
  'domingo',
  'segunda-feira',
  'terça-feira',
  'quarta-feira',
  'quinta-feira',
  'sexta-feira',
  'sábado',
]

const WEEKDAY_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']

const MONTH_LONG = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
]

export const WEEKDAY_LETTERS = [
  { dow: 0, letter: 'D', label: 'Domingo' },
  { dow: 1, letter: 'S', label: 'Segunda-feira' },
  { dow: 2, letter: 'T', label: 'Terça-feira' },
  { dow: 3, letter: 'Q', label: 'Quarta-feira' },
  { dow: 4, letter: 'Q', label: 'Quinta-feira' },
  { dow: 5, letter: 'S', label: 'Sexta-feira' },
  { dow: 6, letter: 'S', label: 'Sábado' },
]

export function addMonthsSafe(iso: string, months: number): string {
  const d = parseISODate(iso)
  const targetDay = d.getDate()
  const next = new Date(d.getFullYear(), d.getMonth() + months, 1)
  const maxDay = new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate()
  next.setDate(Math.min(targetDay, maxDay))
  return toISODate(next)
}

export function addYearsSafe(iso: string, years: number): string {
  const d = parseISODate(iso)
  const targetDay = d.getDate()
  const next = new Date(d.getFullYear() + years, d.getMonth(), 1)
  const maxDay = new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate()
  next.setDate(Math.min(targetDay, maxDay))
  return toISODate(next)
}

/** Rótulos dinâmicos dos presets do dropdown (estilo Google Calendar). */
export function getPresetLabels(startDate: string) {
  const d = parseISODate(startDate)
  const dow = d.getDay()
  const day = d.getDate()
  const month = MONTH_LONG[d.getMonth()]
  return {
    daily: 'Todos os dias',
    weekly: `Semanal: cada ${WEEKDAY_LONG[dow]}`,
    monthly: `Mensal no dia ${day}`,
    yearly: `Anual em ${day} de ${month}`,
    weekdays: 'Todos os dias da semana (segunda a sexta)',
  }
}

/** Cria uma regra padrão a partir de um preset do dropdown. */
export function buildPresetRule(
  preset: 'daily' | 'weekly' | 'monthly' | 'yearly' | 'weekdays',
  startDate: string,
): RecurrenceRule {
  const dow = parseISODate(startDate).getDay()
  if (preset === 'daily') return { freq: 'daily', interval: 1, endKind: 'never' }
  if (preset === 'weekly') return { freq: 'weekly', interval: 1, byWeekdays: [dow], endKind: 'never' }
  if (preset === 'monthly') return { freq: 'monthly', interval: 1, endKind: 'never' }
  if (preset === 'yearly') return { freq: 'yearly', interval: 1, endKind: 'never' }
  return { freq: 'weekly', interval: 1, byWeekdays: [1, 2, 3, 4, 5], endKind: 'never' }
}

/** Formata um resumo legível da regra de recorrência para exibir no dropdown e no popover. */
export function formatRecurrenceLabel(startDate: string, rule: RecurrenceRule | null): string {
  if (!rule) return 'Não se repete'
  const interval = Math.max(1, rule.interval || 1)
  let base = ''
  if (rule.freq === 'daily') {
    base = interval === 1 ? 'Todos os dias' : `A cada ${interval} dias`
  } else if (rule.freq === 'weekly') {
    const days = [...(rule.byWeekdays && rule.byWeekdays.length > 0 ? rule.byWeekdays : [parseISODate(startDate).getDay()])].sort(
      (a, b) => a - b,
    )
    const isWeekdays = days.length === 5 && days.join(',') === '1,2,3,4,5'
    if (interval === 1 && isWeekdays) {
      base = 'Seg a Sex'
    } else {
      const names = days.map((d) => WEEKDAY_SHORT[d]).join(', ')
      base = interval === 1 ? `Semanal: ${names}` : `A cada ${interval} sem.: ${names}`
    }
  } else if (rule.freq === 'monthly') {
    const day = parseISODate(startDate).getDate()
    base = interval === 1 ? `Mensal (dia ${day})` : `A cada ${interval} meses (dia ${day})`
  } else {
    const d = parseISODate(startDate)
    base = interval === 1 ? `Anual (${d.getDate()}/${d.getMonth() + 1})` : `A cada ${interval} anos`
  }

  if (rule.endKind === 'until' && rule.until) {
    const [y, m, dd] = rule.until.split('-')
    return `${base} · até ${dd}/${m}/${y}`
  }
  if (rule.endKind === 'count' && rule.count) {
    return `${base} · ${rule.count}x`
  }
  return base
}

/**
 * Expande uma regra de recorrência em uma lista ordenada de datas YYYY-MM-DD.
 * Para `endKind === 'never'`, gera um horizonte seguro (até 1 ano ou máx. 120 ocorrências)
 * para manter o banco local rápido e leve.
 */
export function expandRecurrence(startDate: string, rule: RecurrenceRule | null): string[] {
  if (!rule) return [startDate]
  const interval = Math.max(1, Math.min(99, Math.round(rule.interval || 1)))
  const maxCount =
    rule.endKind === 'count' ? Math.max(1, Math.min(200, Math.round(rule.count || 1))) : rule.endKind === 'never' ? 120 : 250
  const maxDate =
    rule.endKind === 'until' && rule.until
      ? rule.until
      : rule.endKind === 'never'
        ? addYearsSafe(startDate, rule.freq === 'yearly' ? 5 : 1)
        : addYearsSafe(startDate, 5)

  const dates: string[] = []

  if (rule.freq === 'daily') {
    let cur = startDate
    while (dates.length < maxCount && cur <= maxDate) {
      dates.push(cur)
      cur = addDays(cur, interval)
    }
    return dates.length > 0 ? dates : [startDate]
  }

  if (rule.freq === 'weekly') {
    const startObj = parseISODate(startDate)
    const startDow = startObj.getDay()
    const days = [...new Set(rule.byWeekdays && rule.byWeekdays.length > 0 ? rule.byWeekdays : [startDow])].sort(
      (a, b) => a - b,
    )
    // Início da semana (domingo) da data inicial
    const week0Sunday = addDays(startDate, -startDow)
    for (let weekIdx = 0; weekIdx < 260 && dates.length < maxCount; weekIdx++) {
      const sunday = addDays(week0Sunday, weekIdx * interval * 7)
      if (sunday > maxDate) break
      for (const dow of days) {
        const iso = addDays(sunday, dow)
        if (iso < startDate) continue
        if (iso > maxDate) break
        dates.push(iso)
        if (dates.length >= maxCount) break
      }
    }
    return dates.length > 0 ? dates : [startDate]
  }

  if (rule.freq === 'monthly') {
    for (let i = 0; i < 240 && dates.length < maxCount; i++) {
      const cur = addMonthsSafe(startDate, i * interval)
      if (cur > maxDate) break
      dates.push(cur)
    }
    return dates.length > 0 ? dates : [startDate]
  }

  // yearly
  for (let i = 0; i < 30 && dates.length < maxCount; i++) {
    const cur = addYearsSafe(startDate, i * interval)
    if (cur > maxDate) break
    dates.push(cur)
  }
  return dates.length > 0 ? dates : [startDate]
}

/**
 * Infere a regra de recorrência a partir das datas existentes de uma série
 * (usado especialmente para eventos recorrentes importados do Google Calendar).
 */
export function inferRecurrenceFromDates(rawDates: string[]): RecurrenceRule | null {
  const unique = [...new Set(rawDates.filter(Boolean))].sort()
  if (unique.length < 2) return null

  const lastDate = unique[unique.length - 1]
  const parsed = unique.map(parseISODate)
  const diffs: number[] = []
  for (let i = 1; i < parsed.length; i++) {
    diffs.push(Math.round((parsed[i].getTime() - parsed[i - 1].getTime()) / 86_400_000))
  }

  // 1) Diária (todos os intervalos iguais e < 7)
  if (diffs.every((d) => d === diffs[0]) && diffs[0] >= 1 && diffs[0] < 7) {
    return { freq: 'daily', interval: diffs[0], endKind: 'until', until: lastDate }
  }

  // 2) Anual (mesmo dia e mês, anos crescentes)
  const sameDayAndMonth = parsed.every(
    (d) => d.getDate() === parsed[0].getDate() && d.getMonth() === parsed[0].getMonth(),
  )
  if (sameDayAndMonth && diffs[0] >= 360) {
    const yearDiff = Math.max(1, parsed[1].getFullYear() - parsed[0].getFullYear())
    return { freq: 'yearly', interval: yearDiff, endKind: 'until', until: lastDate }
  }

  // 3) Mensal (mesmo dia do mês e intervalos entre 28 e 31 dias * k)
  const sameDom = parsed.every((d) => d.getDate() === parsed[0].getDate())
  if (sameDom && diffs.every((d) => d >= 28)) {
    const mDiff = Math.max(
      1,
      (parsed[1].getFullYear() - parsed[0].getFullYear()) * 12 + (parsed[1].getMonth() - parsed[0].getMonth()),
    )
    return { freq: 'monthly', interval: mDiff, endKind: 'until', until: lastDate }
  }

  // 4) Semanal (1 ou vários dias da semana, ex.: Seg e Qua, ou Seg a Sex)
  const weekdays = [...new Set(parsed.map((d) => d.getDay()))].sort((a, b) => a - b)
  // Calcula intervalo em semanas usando a primeira repetição do mesmo dia da semana
  let weekInterval = 1
  const firstDow = parsed[0].getDay()
  for (let i = 1; i < parsed.length; i++) {
    if (parsed[i].getDay() === firstDow) {
      const daysBetween = Math.round((parsed[i].getTime() - parsed[0].getTime()) / 86_400_000)
      if (daysBetween >= 7 && daysBetween % 7 === 0) {
        weekInterval = Math.max(1, Math.round(daysBetween / 7))
      }
      break
    }
  }
  return {
    freq: 'weekly',
    interval: weekInterval,
    byWeekdays: weekdays,
    endKind: 'until',
    until: lastDate,
  }
}
