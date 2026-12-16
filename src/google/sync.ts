import { db, type Bullet } from '../db/db'
import { addDays, toISODate, uid } from '../lib/date'
import { runWithoutHistory } from '../lib/history'
import { clearAllDeletes, clearDeletesForCalendar, pendingDeletes, unqueueDelete, withoutTracking } from './track'
import { withoutCloudTracking } from '../cloud/track'

/**
 * Sincronização em mão dupla entre os eventos (○) do diário e a agenda
 * principal do Google.
 *
 * Cada rodada:
 * 1. Traz do Google o que mudou desde a última vez (syncToken). Na primeira
 *    vez, traz de 30 dias atrás até 1 ano à frente.
 * 2. Envia o que mudou aqui: exclusões pendentes e eventos com `gcalDirty`.
 *
 * Conflito (mudou dos dois lados): vale a alteração mais recente.
 * Só o título, o dia e o horário vão e voltam; tópico e "feito" ficam só no app.
 */

const API_BASE = 'https://www.googleapis.com/calendar/v3'
const STATE_KEY = 'bp-gcal'
const CAL_PREFS_KEY = 'bp-gcal-cals'
/** Eventos do app mais antigos que isto não são enviados ao Google. */
const PAST_DAYS = 30

export interface GcalApi {
  /** Access token; `force` pede um novo (o atual foi recusado). */
  token: (force: boolean) => Promise<string>
  fetch: typeof fetch
}

export interface GCalendarInfo {
  id: string
  summary: string
  primary?: boolean
  backgroundColor?: string
  accessRole?: string
}

export interface GcalPrefs {
  /** IDs das agendas do Google marcadas para sincronizar (sempre usa 'primary' para a principal). */
  enabledIds: string[]
  /** Vínculo opcional: calendarId → topicId do Bullet Point */
  topicByCal: Record<string, string>
  /** Cor de cada agenda do Google (backgroundColor) */
  colorByCal?: Record<string, string>
  /** Cache de agendas somente leitura (ex.: Aniversários / Feriados) para não tentar enviar edições */
  readOnlyIds?: string[]
}

const SYNC_SCHEMA_VER = 4

interface SyncState {
  ver?: number
  /** Legado (migrado para syncTokens['primary']) */
  syncToken?: string
  syncTokens?: Record<string, string>
}

export interface GEvent {
  id: string
  status?: string
  summary?: string
  location?: string
  description?: string
  hangoutLink?: string
  conferenceData?: { entryPoints?: { entryPointType?: string; uri?: string }[] }
  transparency?: 'opaque' | 'transparent'
  reminders?: { useDefault?: boolean; overrides?: { method?: string; minutes?: number }[] }
  attendees?: { email?: string; displayName?: string }[]
  colorId?: string
  recurringEventId?: string
  updated?: string
  start?: { date?: string; dateTime?: string }
  end?: { date?: string; dateTime?: string }
}

/** Paleta oficial de cores individuais de eventos do Google Calendar (colorId "1".."11"). */
const GOOGLE_EVENT_COLORS: Record<string, string> = {
  '1': '#7986cb', // Lavanda
  '2': '#33b679', // Sálvia
  '3': '#8e24aa', // Uva
  '4': '#e67c73', // Flamingo
  '5': '#f6bf26', // Banana
  '6': '#f4511e', // Tangerina
  '7': '#039be5', // Pavão
  '8': '#616161', // Grafite
  '9': '#3f51b5', // Mirtilo
  '10': '#0b8043', // Manjericão
  '11': '#d50000', // Tomate
}

const HEX_TO_GOOGLE_COLOR_ID: Record<string, string> = Object.fromEntries(
  Object.entries(GOOGLE_EVENT_COLORS).map(([id, hex]) => [hex.toLowerCase(), id]),
)

export class GoogleError extends Error {
  readonly status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

function loadState(): SyncState {
  try {
    const raw = JSON.parse(localStorage.getItem(STATE_KEY) ?? '{}') as SyncState
    if (raw.ver !== SYNC_SCHEMA_VER) return { ver: SYNC_SCHEMA_VER, syncTokens: {} }
    const syncTokens: Record<string, string> = { ...(raw.syncTokens ?? {}) }
    if (raw.syncToken && !syncTokens.primary) syncTokens.primary = raw.syncToken
    return { ver: SYNC_SCHEMA_VER, syncTokens }
  } catch {
    return { ver: SYNC_SCHEMA_VER, syncTokens: {} }
  }
}
const saveState = (s: SyncState) =>
  localStorage.setItem(STATE_KEY, JSON.stringify({ ver: SYNC_SCHEMA_VER, syncTokens: s.syncTokens ?? {} }))

export function loadCalendarPrefs(): GcalPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(CAL_PREFS_KEY) ?? '{}') as Partial<GcalPrefs>
    const enabledIds = Array.isArray(raw.enabledIds) && raw.enabledIds.length > 0 ? raw.enabledIds : ['primary']
    return {
      enabledIds,
      topicByCal: raw.topicByCal ?? {},
      colorByCal: raw.colorByCal ?? {},
      readOnlyIds: raw.readOnlyIds ?? [],
    }
  } catch {
    return { enabledIds: ['primary'], topicByCal: {}, colorByCal: {}, readOnlyIds: [] }
  }
}

export function saveCalendarPrefs(prefs: GcalPrefs) {
  localStorage.setItem(CAL_PREFS_KEY, JSON.stringify(prefs))
}

/** Esquece o ponto da última sincronização: a próxima relê as agendas selecionadas. */
export function resetSyncState(calId?: string) {
  if (!calId) {
    localStorage.removeItem(STATE_KEY)
    return
  }
  const st = loadState()
  if (st.syncTokens) delete st.syncTokens[calId]
  saveState(st)
}

/** Remove localmente os eventos trazidos de uma agenda desmarcada (sem apagar no Google, nem na Nuvem, nem na Lixeira). */
export async function purgeLocalCalendarEvents(calId: string) {
  const prefix = `${calId}::`
  clearDeletesForCalendar(calId)
  await withoutTracking(() =>
    withoutCloudTracking(() =>
      runWithoutHistory(async () => {
        const ids = (
          await db.bullets
            .filter((b) => b.gcalCalendarId === calId || (calId !== 'primary' && !!b.gcalId?.startsWith(prefix)))
            .toArray()
        ).map((b) => b.id)
        if (ids.length > 0) await db.bullets.bulkDelete(ids)
      }),
    ),
  )
  resetSyncState(calId)
}

/** Atualiza localmente o tópico padrão dos eventos já importados de uma agenda (1 transação rápida, sem re-baixar do Google). */
export async function retagLocalCalendarEvents(calId: string, topicId: string) {
  const prefix = `${calId}::`
  const nextTopic = topicId || undefined
  await withoutTracking(() =>
    runWithoutHistory(async () => {
      await db.transaction('rw', db.bullets, async () => {
        const list = await db.bullets
          .filter((b) => b.gcalCalendarId === calId || (calId !== 'primary' && !!b.gcalId?.startsWith(prefix)))
          .toArray()
        if (list.length === 0) return
        const updates = list.map((b) => ({
          ...b,
          topicId: nextTopic,
          gcalSync: uid(),
        }))
        await db.bullets.bulkPut(updates)
      })
    }),
  )
}

const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504])
const sleep = (ms: number) => new Promise((r) => window.setTimeout(r, ms))

async function call<T>(api: GcalApi, method: string, path: string, body?: unknown): Promise<T | null> {
  const url = path.startsWith('http') ? path : `${API_BASE}${path}`
  const send = async (force: boolean) =>
    api.fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${await api.token(force)}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(20_000) : undefined,
    })

  // Padrão oficial Google APIs: backoff exponencial curto em 429 / 5xx (máx. 3 tentativas)
  let res: Response | null = null
  for (let attempt = 0; attempt < 3; attempt++) {
    res = await send(false)
    if (res.status === 401) res = await send(true)
    if (!RETRYABLE_STATUS.has(res.status) || attempt === 2) break
    await sleep(400 * Math.pow(2, attempt) + Math.floor(Math.random() * 200))
  }
  if (!res) throw new GoogleError('Sem resposta do Google Agenda', 0)
  if (res.status === 204) return null
  if (!res.ok) {
    let msg = `${res.status}`
    try {
      msg = ((await res.json()) as { error?: { message?: string } }).error?.message ?? msg
    } catch {
      /* corpo vazio */
    }
    throw new GoogleError(msg, res.status)
  }
  return (await res.json()) as T
}

/** Lista todas as agendas visíveis da conta Google (principal + secundárias + compartilhadas). */
export async function fetchCalendarList(api: GcalApi): Promise<GCalendarInfo[]> {
  const page = await call<{
    items?: {
      id: string
      summary?: string
      summaryOverride?: string
      primary?: boolean
      backgroundColor?: string
      accessRole?: string
      hidden?: boolean
    }[]
  }>(api, 'GET', '/users/me/calendarList?minAccessRole=reader')
  const items = (page?.items ?? [])
    .filter((c) => !c.hidden)
    .map<GCalendarInfo>((c) => ({
      id: c.primary ? 'primary' : c.id,
      summary: (c.summaryOverride || c.summary || c.id).trim(),
      primary: !!c.primary,
      backgroundColor: c.backgroundColor,
      accessRole: c.accessRole,
    }))
    .sort((a, b) => (a.primary ? -1 : b.primary ? 1 : a.summary.localeCompare(b.summary, 'pt-BR')))

  // Atualiza cache de agendas somente leitura e cores das agendas
  const prefs = loadCalendarPrefs()
  const readOnlyIds = items
    .filter((c) => c.accessRole !== 'owner' && c.accessRole !== 'writer')
    .map((c) => c.id)
  const colorByCal: Record<string, string> = { ...(prefs.colorByCal ?? {}) }
  for (const c of items) {
    if (c.backgroundColor) colorByCal[c.id] = c.backgroundColor
  }
  saveCalendarPrefs({ ...prefs, readOnlyIds, colorByCal })
  return items
}

// ---------- conversão ----------

const pad = (n: number) => String(n).padStart(2, '0')
const hhmm = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`

function cleanDescription(raw?: string): string | undefined {
  const desc = raw
    ?.replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim()
  return desc ? desc.slice(0, 800) : undefined
}

/** Evento do Google → campos completos do bullet (local, descrição, Meet, convidados, cor e meia-noite). */
export function fromGoogle(
  ev: GEvent,
  calColor?: string,
): Pick<
  Bullet,
  | 'date'
  | 'time'
  | 'endTime'
  | 'endDate'
  | 'text'
  | 'location'
  | 'description'
  | 'meetLink'
  | 'busy'
  | 'reminderMin'
  | 'attendees'
  | 'color'
  | 'seriesId'
> {
  const text = ev.summary?.trim() || '(sem título)'
  const location = ev.location?.trim() || undefined
  const description = cleanDescription(ev.description)
  const meetLink =
    ev.hangoutLink?.trim() ||
    ev.conferenceData?.entryPoints?.find((ep) => ep.entryPointType === 'video' && ep.uri)?.uri?.trim() ||
    undefined
  const busy = ev.transparency === 'transparent' ? false : true
  const reminderMin = ev.reminders?.overrides?.[0]?.minutes
  const attendees = ev.attendees
    ?.map((a) => (a.displayName || a.email || '').trim())
    .filter(Boolean)
  const color = (ev.colorId && GOOGLE_EVENT_COLORS[ev.colorId]) || calColor || undefined
  const extra = {
    text,
    location,
    description,
    meetLink,
    busy,
    reminderMin: typeof reminderMin === 'number' ? reminderMin : undefined,
    attendees: attendees && attendees.length > 0 ? attendees : undefined,
    color,
    seriesId: ev.recurringEventId || undefined,
  }
  if (ev.start?.dateTime) {
    const start = new Date(ev.start.dateTime)
    const end = ev.end?.dateTime ? new Date(ev.end.dateTime) : undefined
    const date = toISODate(start)
    if (end) {
      const endIso = toISODate(end)
      const endClock = hhmm(end)
      if (endIso === date) {
        return { date, time: hhmm(start), endTime: endClock, endDate: undefined, ...extra }
      }
      if (endIso > date) {
        if (endClock === '00:00' && endIso === addDays(date, 1)) {
          return { date, time: hhmm(start), endTime: '23:59', endDate: undefined, ...extra }
        }
        return { date, time: hhmm(start), endTime: endClock, endDate: endIso, ...extra }
      }
    }
    return { date, time: hhmm(start), endTime: undefined, endDate: undefined, ...extra }
  }
  return { date: ev.start?.date ?? toISODate(), time: undefined, endTime: undefined, endDate: undefined, ...extra }
}

/** Bullet → corpo do evento no Google (preservando local, descrição, cor e disponibilidade). */
export function toGoogle(b: Bullet) {
  const colorId = b.color ? HEX_TO_GOOGLE_COLOR_ID[b.color.toLowerCase()] : undefined
  const common = {
    summary: b.text,
    ...(b.location !== undefined ? { location: b.location || '' } : {}),
    ...(b.description !== undefined ? { description: b.description || '' } : {}),
    ...(b.busy === false ? { transparency: 'transparent' } : b.busy === true ? { transparency: 'opaque' } : {}),
    ...(colorId ? { colorId } : {}),
  }
  if (!b.time) {
    const endDay = b.endDate && b.endDate >= b.date ? addDays(b.endDate, 1) : addDays(b.date, 1)
    return {
      ...common,
      start: { date: b.date, dateTime: null, timeZone: null },
      end: { date: endDay, dateTime: null, timeZone: null },
    }
  }
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  let endDate = b.endDate && b.endDate > b.date ? b.endDate : b.date
  let end = b.endTime && (endDate > b.date || b.endTime > b.time) ? b.endTime : undefined
  if (!end) {
    // Sem fim: 1 hora de duração.
    const [h, m] = b.time.split(':').map(Number)
    const d = new Date(2000, 0, 1, h + 1, m)
    end = hhmm(d)
    if (d.getDate() !== 1) endDate = addDays(b.date, 1)
  }
  return {
    ...common,
    start: { dateTime: `${b.date}T${b.time}:00`, timeZone, date: null },
    end: { dateTime: `${endDate}T${end}:00`, timeZone, date: null },
  }
}

// ---------- 1. trazer do Google ----------

function makeLocalGcalId(calId: string, eventId: string): string {
  return calId === 'primary' ? eventId : `${calId}::${eventId}`
}

function splitLocalGcalId(storedId: string, fallbackCalId?: string): { calId: string; eventId: string } {
  const sep = storedId.indexOf('::')
  if (sep > 0) {
    return { calId: storedId.slice(0, sep), eventId: storedId.slice(sep + 2) }
  }
  return { calId: fallbackCalId || 'primary', eventId: storedId }
}

const MAX_SYNC_PAGES = 25

async function pullCalendar(
  api: GcalApi,
  calId: string,
  defaultTopicId?: string,
  calColor?: string,
): Promise<number> {
  const state = loadState()
  const items: GEvent[] = []
  let syncToken = state.syncTokens?.[calId]
  let pageToken: string | undefined
  let nextSyncToken: string | undefined
  let retriedFull = false
  const calPath = `/calendars/${encodeURIComponent(calId)}`

  for (let pageCount = 0; pageCount < MAX_SYNC_PAGES; pageCount++) {
    // Padrão oficial Google Calendar API: nunca misturar timeMin/timeMax quando syncToken estiver presente
    const q = new URLSearchParams({ singleEvents: 'true', maxResults: '250', showDeleted: 'true' })
    if (syncToken) {
      q.set('syncToken', syncToken)
    } else {
      q.set('timeMin', new Date(addDays(toISODate(), -PAST_DAYS) + 'T00:00:00').toISOString())
      q.set('timeMax', new Date(addDays(toISODate(), 365) + 'T00:00:00').toISOString())
    }
    if (pageToken) q.set('pageToken', pageToken)

    let page: { items?: GEvent[]; nextPageToken?: string; nextSyncToken?: string } | null
    try {
      page = await call(api, 'GET', `${calPath}/events?${q}`)
    } catch (e) {
      // 410 Gone (fullSyncRequired): limpa token expirado e recomeça full sync uma única vez
      if (e instanceof GoogleError && e.status === 410 && syncToken && !retriedFull) {
        retriedFull = true
        syncToken = undefined
        pageToken = undefined
        items.length = 0
        resetSyncState(calId)
        continue
      }
      throw e
    }
    items.push(...(page?.items ?? []))
    pageToken = page?.nextPageToken
    if (!pageToken) {
      nextSyncToken = page?.nextSyncToken
      break
    }
  }

  await applyRemoteBatch(items, calId, defaultTopicId, calColor)
  const latest = loadState()
  if (nextSyncToken) {
    saveState({ syncTokens: { ...(latest.syncTokens ?? {}), [calId]: nextSyncToken } })
  }
  return items.length
}

async function pull(api: GcalApi): Promise<number> {
  let prefs = loadCalendarPrefs()
  // Garante cores atualizadas das agendas se ainda não foram carregadas
  if (!prefs.colorByCal || Object.keys(prefs.colorByCal).length === 0) {
    try {
      await fetchCalendarList(api)
      prefs = loadCalendarPrefs()
    } catch {
      /* escopo antigo sem calendarlist: segue só com primary */
    }
  }
  let total = 0
  for (const calId of prefs.enabledIds) {
    try {
      total += await pullCalendar(api, calId, prefs.topicByCal[calId] || undefined, prefs.colorByCal?.[calId])
    } catch (e) {
      // Se uma agenda secundária sumiu (404) ou perdeu acesso (403), não bloqueia as outras
      if (calId !== 'primary' && e instanceof GoogleError && (e.status === 404 || e.status === 403)) continue
      throw e
    }
  }
  return total
}

/** Aplica todos os eventos de uma agenda em 1 única transação IndexedDB (rápido e sem travar a UI). */
async function applyRemoteBatch(items: GEvent[], calId: string, defaultTopicId?: string, calColor?: string) {
  if (items.length === 0) return
  const prefix = `${calId}::`
  const syncStamp = uid()

  await withoutTracking(() =>
    db.transaction('rw', db.bullets, async () => {
      const existing = await db.bullets
        .filter((b) => !!b.gcalId && (b.gcalCalendarId === calId || (calId === 'primary' ? !b.gcalId.includes('::') : b.gcalId.startsWith(prefix))))
        .toArray()
      const byGcalId = new Map<string, Bullet>()
      for (const b of existing) {
        if (b.gcalId) byGcalId.set(b.gcalId, b)
      }

      const toPut: Bullet[] = []
      const toDeleteIds: string[] = []
      const nowBase = Date.now()
      let addedIdx = 0

      for (const ev of items) {
        const storedId = makeLocalGcalId(calId, ev.id)
        const local = byGcalId.get(storedId)
        const remoteTime = ev.updated ? Date.parse(ev.updated) : nowBase
        const localWins = local?.gcalDirty && (local.updatedAt ?? 0) > remoteTime

        if (ev.status === 'cancelled') {
          if (local && !localWins) {
            toDeleteIds.push(local.id)
            byGcalId.delete(storedId)
            unqueueDelete(storedId)
          }
          continue
        }
        if (localWins) continue

        const fields = fromGoogle(ev, calColor)
        if (local) {
          const updated: Bullet = {
            ...local,
            ...fields,
            gcalCalendarId: calId,
            ...(defaultTopicId && !local.topicId ? { topicId: defaultTopicId } : {}),
            updatedAt: remoteTime,
            gcalDirty: false,
            gcalSync: syncStamp,
          }
          byGcalId.set(storedId, updated)
          toPut.push(updated)
        } else {
          const created: Bullet = {
            id: uid(),
            type: 'event',
            status: 'open',
            createdAt: nowBase + addedIdx++,
            ...fields,
            topicId: defaultTopicId || undefined,
            gcalId: storedId,
            gcalCalendarId: calId,
            updatedAt: remoteTime,
            gcalDirty: false,
            gcalSync: syncStamp,
          }
          byGcalId.set(storedId, created)
          toPut.push(created)
        }
      }

      if (toDeleteIds.length > 0) await db.bullets.bulkDelete(toDeleteIds)
      if (toPut.length > 0) await db.bullets.bulkPut(toPut)
    }),
  )
}

// ---------- 2. enviar ao Google ----------

const gone = (e: unknown) => e instanceof GoogleError && (e.status === 404 || e.status === 410)

async function push(api: GcalApi): Promise<number> {
  const prefs = loadCalendarPrefs()
  const enabledSet = new Set(prefs.enabledIds)
  const readOnly = new Set(prefs.readOnlyIds ?? [])
  let sent = 0

  const deletes = pendingDeletes()
  // Proteção contra fila corrompida em massa (ex.: resíduo de desmarcar agenda antes da v0.1.15)
  if (deletes.length > 25) {
    clearAllDeletes()
  } else {
    for (const storedId of deletes) {
      const { calId, eventId } = splitLocalGcalId(storedId)
      if (enabledSet.has(calId) && !readOnly.has(calId)) {
        try {
          await call(api, 'DELETE', `/calendars/${encodeURIComponent(calId)}/events/${encodeURIComponent(eventId)}`)
        } catch (e) {
          if (!gone(e)) throw e
        }
        sent++
      }
      unqueueDelete(storedId)
    }
  }

  const oldest = addDays(toISODate(), -PAST_DAYS)
  const dirty = await db.bullets.filter((b) => !!b.gcalDirty).toArray()
  for (const b of dirty) {
    let storedGcalId = b.gcalId
    const targetCalId = b.gcalCalendarId || (storedGcalId ? splitLocalGcalId(storedGcalId).calId : 'primary')
    if (!enabledSet.has(targetCalId) || readOnly.has(targetCalId)) {
      // Agenda desmarcada ou somente leitura no Google: apenas limpa a flag local
      await db.bullets.update(b.id, { gcalDirty: false, gcalSync: uid() })
      continue
    }
    const calPath = `/calendars/${encodeURIComponent(targetCalId)}`

    if (b.type !== 'event') {
      // Deixou de ser evento: sai da agenda.
      if (storedGcalId) {
        const { eventId } = splitLocalGcalId(storedGcalId, targetCalId)
        try {
          await call(api, 'DELETE', `${calPath}/events/${encodeURIComponent(eventId)}`)
        } catch (e) {
          if (!gone(e)) throw e
        }
        storedGcalId = undefined
        sent++
      }
    } else if (storedGcalId || b.date >= oldest) {
      const body = toGoogle(b)
      let res: GEvent | null = null
      if (storedGcalId) {
        const { eventId } = splitLocalGcalId(storedGcalId, targetCalId)
        try {
          res = await call<GEvent>(api, 'PATCH', `${calPath}/events/${encodeURIComponent(eventId)}`, body)
        } catch (e) {
          if (!gone(e)) throw e // excluído lá enquanto mudava aqui: cria de novo
        }
      }
      // Ao criar, os null (que servem para apagar campos ao editar) ficam de fora.
      res ??= await call<GEvent>(
        api,
        'POST',
        `${calPath}/events`,
        JSON.parse(JSON.stringify(body, (_k, v: unknown) => v ?? undefined)),
      )
      if (res?.id) storedGcalId = makeLocalGcalId(targetCalId, res.id)
      sent++
    }
    // Só limpa a marca se ninguém mexeu no bullet durante o envio.
    await db.transaction('rw', db.bullets, async () => {
      const cur = await db.bullets.get(b.id)
      if (!cur) return
      const unchanged = cur.updatedAt === b.updatedAt
      await db.bullets.update(b.id, {
        gcalId: storedGcalId,
        gcalCalendarId: storedGcalId ? targetCalId : undefined,
        gcalDirty: !unchanged,
        gcalSync: uid(),
      })
    })
  }
  return sent
}

// ---------- rodada completa ----------

let running: Promise<SyncResult> | null = null
let rerunRequested = false

export interface SyncResult {
  received: number
  sent: number
}

/** Uma rodada de sincronização (se já houver uma rodando e outra for pedida, enfileira 1 re-rodada limpa ao terminar). */
export function syncOnce(api: GcalApi): Promise<SyncResult> {
  if (running) {
    rerunRequested = true
    return running
  }
  running = runWithoutHistory(async () => {
    let totalReceived = 0
    let totalSent = 0
    try {
      do {
        rerunRequested = false
        totalReceived += await pull(api)
        totalSent += await push(api)
      } while (rerunRequested)
      return { received: totalReceived, sent: totalSent }
    } finally {
      rerunRequested = false
      running = null
    }
  })
  return running
}

/**
 * Logo depois de conectar: os eventos que já existiam no app (dos últimos
 * 30 dias em diante) também vão para o Google.
 */
export async function markExistingEvents() {
  const oldest = addDays(toISODate(), -PAST_DAYS)
  await db.bullets
    .where('date')
    .aboveOrEqual(oldest)
    .filter((b) => b.type === 'event' && !b.gcalId)
    .modify({ gcalDirty: true, gcalSync: uid() })
}

// Em desenvolvimento: para testar pelo console / por script.
if (import.meta.env.DEV) {
  ;(globalThis as Record<string, unknown>).gcal = { syncOnce, resetSyncState, markExistingEvents, fromGoogle, toGoogle, pendingDeletes }
}
