import { useSyncExternalStore } from 'react'

/** Datas sempre no fuso local, formato YYYY-MM-DD. */
export function toISODate(d: Date = new Date()): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function parseISODate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d)
}

export function addDays(iso: string, n: number): string {
  const d = parseISODate(iso)
  d.setDate(d.getDate() + n)
  return toISODate(d)
}

/** Lista dos últimos N dias terminando hoje (mais antigo primeiro). */
export function lastNDays(n: number, end: string = toISODate()): string[] {
  return Array.from({ length: n }, (_, i) => addDays(end, i - (n - 1)))
}

export function formatDuration(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  const mm = String(m).padStart(2, '0')
  const ss = String(sec).padStart(2, '0')
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
}

export function formatMinutes(totalSec: number): string {
  const min = Math.round(totalSec / 60)
  if (min < 60) return `${min} min`
  return `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, '0')}min`
}

const weekdayFmt = new Intl.DateTimeFormat('pt-BR', { weekday: 'short' })
const longFmt = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })
const shortFmt = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit' })

export const weekdayShort = (iso: string) => weekdayFmt.format(parseISODate(iso)).replace('.', '')
export const dateLong = (iso: string) => longFmt.format(parseISODate(iso))
export const dateShort = (iso: string) => shortFmt.format(parseISODate(iso))

export const uid = () => crypto.randomUUID()

/** Horário de um evento: "09:00–10:00", "09:00" ou "" (dia inteiro). */
export function timeLabel(b: { time?: string; endTime?: string }): string {
  if (!b.time) return ''
  return b.endTime ? `${b.time}–${b.endTime}` : b.time
}

const DATE_EVENT = 'bp:select-date'
const CAL_DATE_EVENT = 'bp:select-cal-date'
const OPEN_NOTE_EVENT = 'bp:open-note-title'
const YT_CTRL_EVENT = 'bp:yt-control'

/** Faz a janela de Diário aberta pular para a data escolhida (ex.: ao clicar num dia do Calendário). */
export function selectJournalDate(iso: string) {
  window.dispatchEvent(new CustomEvent<string>(DATE_EVENT, { detail: iso }))
}

export function onSelectJournalDate(fn: (iso: string) => void): () => void {
  const handler = (e: Event) => fn((e as CustomEvent<string>).detail)
  window.addEventListener(DATE_EVENT, handler)
  return () => window.removeEventListener(DATE_EVENT, handler)
}

/** Faz a janela de Calendário aberta acompanhar a data escolhida no Diário. */
export function selectCalendarDate(iso: string) {
  window.dispatchEvent(new CustomEvent<string>(CAL_DATE_EVENT, { detail: iso }))
}

export function onSelectCalendarDate(fn: (iso: string) => void): () => void {
  const handler = (e: Event) => fn((e as CustomEvent<string>).detail)
  window.addEventListener(CAL_DATE_EVENT, handler)
  return () => window.removeEventListener(CAL_DATE_EVENT, handler)
}

/** Faz a janela de Notas abrir (ou criar) uma nota pelo título (ex.: clique em [[Nota]] no Diário). */
export function openNoteByTitle(title: string) {
  window.dispatchEvent(new CustomEvent<string>(OPEN_NOTE_EVENT, { detail: title }))
}

export function onOpenNoteByTitle(fn: (title: string) => void): () => void {
  const handler = (e: Event) => fn((e as CustomEvent<string>).detail)
  window.addEventListener(OPEN_NOTE_EVENT, handler)
  return () => window.removeEventListener(OPEN_NOTE_EVENT, handler)
}

/** Envia comando play/pause para o player do YouTube (usado pela sincronização com Foco). */
export function emitYouTubeControl(cmd: 'play' | 'pause') {
  window.dispatchEvent(new CustomEvent<'play' | 'pause'>(YT_CTRL_EVENT, { detail: cmd }))
}

export function onYouTubeControl(fn: (cmd: 'play' | 'pause') => void): () => void {
  const handler = (e: Event) => fn((e as CustomEvent<'play' | 'pause'>).detail)
  window.addEventListener(YT_CTRL_EVENT, handler)
  return () => window.removeEventListener(YT_CTRL_EVENT, handler)
}

/* ---------- Virada automática do dia (meia-noite / retorno da suspensão) ---------- */
let currentToday = toISODate()
const todayListeners = new Set<() => void>()
let midnightTimer: number | null = null
let heartbeatTimer: number | null = null

function checkTodayRollover() {
  const fresh = toISODate()
  if (fresh !== currentToday) {
    currentToday = fresh
    todayListeners.forEach((fn) => fn())
  }
}

function scheduleNextMidnight() {
  if (midnightTimer !== null) window.clearTimeout(midnightTimer)
  const now = new Date()
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1, 0)
  const delay = Math.max(1000, next.getTime() - now.getTime())
  midnightTimer = window.setTimeout(() => {
    checkTodayRollover()
    scheduleNextMidnight()
  }, delay)
}

function onWakeCheck() {
  if (document.visibilityState === 'visible') {
    checkTodayRollover()
    scheduleNextMidnight()
  }
}

function subscribeToday(fn: () => void): () => void {
  todayListeners.add(fn)
  if (todayListeners.size === 1) {
    checkTodayRollover()
    scheduleNextMidnight()
    heartbeatTimer = window.setInterval(checkTodayRollover, 60_000)
    window.addEventListener('focus', checkTodayRollover)
    document.addEventListener('visibilitychange', onWakeCheck)
  }
  return () => {
    todayListeners.delete(fn)
    if (todayListeners.size === 0) {
      if (midnightTimer !== null) {
        window.clearTimeout(midnightTimer)
        midnightTimer = null
      }
      if (heartbeatTimer !== null) {
        window.clearInterval(heartbeatTimer)
        heartbeatTimer = null
      }
      window.removeEventListener('focus', checkTodayRollover)
      document.removeEventListener('visibilitychange', onWakeCheck)
    }
  }
}

/**
 * Retorna a data de hoje (YYYY-MM-DD) e atualiza automaticamente todos os
 * módulos assim que o relógio vira meia-noite ou o PC acorda da suspensão.
 */
export function useToday(): string {
  return useSyncExternalStore(subscribeToday, () => currentToday)
}
