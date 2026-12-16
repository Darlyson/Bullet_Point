import Dexie, { type EntityTable } from 'dexie'
import type { RecurrenceRule } from '../lib/recurrence'

/**
 * Modelo de dados.
 * O "Tópico" é o elo central: hábitos, bullets, notas e sessões de foco
 * podem apontar para um topicId. IDs são UUID (string) para facilitar
 * sincronização com a nuvem no futuro.
 */

export interface Topic {
  id: string
  name: string
  color: string
  createdAt: number
}

export type HabitPeriod = 'morning' | 'afternoon' | 'day' | 'night' | 'other'

export interface Habit {
  id: string
  name: string
  topicId?: string
  color: string
  /** Ícone, emoji ou texto curto (1–2 letras) do hábito */
  icon?: string
  /** Seção/período do dia (Manhã, Tarde, Dia, Noite, Outros) */
  period?: HabitPeriod
  /** Meta de dias por semana (1–7) */
  targetPerWeek: number
  /** Objetivo diário: 1 = "Conquiste tudo"; >1 = "Alcance uma certa quantia" (ex.: 2 banhos, 8 copos) */
  dailyGoal?: number
  /** Valor mínimo opcional para o dia já contar como concluído (ex.: meta 4 banhos, mínimo 1) */
  dailyMin?: number
  /** Incremento por clique no check-in (padrão: 1) */
  dailyStep?: number
  /** Unidade da contagem diária (ex.: "Contagem", "Copos", "Minutos", "Páginas") */
  unit?: string
  /** Data de início do hábito (YYYY-MM-DD; padrão: dia de criação) */
  startDate?: string
  /** Horários de lembrete no formato "HH:MM" (ex.: ["07:00", "18:00"]) */
  reminders?: string[]
  /** Dias de meta: 0 = Para sempre, ou 7, 21, 30, 100, 365 */
  targetDays?: number
  /** Perguntar pensamento/registro ao concluir check-in */
  recordEnable?: boolean
  archived: boolean
  createdAt: number
}

export interface HabitLog {
  id: string
  habitId: string
  /** Data local no formato YYYY-MM-DD */
  date: string
  /** Quantidade concluída no dia (padrão: dailyGoal ou 1) */
  value?: number
  /** Pensamento / anotação opcional do check-in no dia */
  note?: string
}

export type BulletType = 'task' | 'event' | 'note'
export type BulletStatus = 'open' | 'done' | 'migrated' | 'cancelled'
export type BulletSignifier = 'priority' | 'idea'

export interface BulletSubtask {
  id: string
  text: string
  done: boolean
}

export interface Bullet {
  id: string
  date: string
  type: BulletType
  status: BulletStatus
  text: string
  topicId?: string
  createdAt: number
  /** Signifier do método BuJo: ★ (priority) ou ! (idea) */
  signifier?: BulletSignifier
  /** Local / endereço do evento (ex.: Centro de Informática - UFPB) */
  location?: string
  /** Descrição detalhada do evento */
  description?: string
  /** Link de videoconferência (ex.: Google Meet) */
  meetLink?: string
  /** Disponibilidade no calendário: true = Ocupado (padrão), false = Livre */
  busy?: boolean
  /** Notificação em minutos antes do evento (ex.: 10, 30, 60) */
  reminderMin?: number
  /** ID compartilhado entre ocorrências de uma mesma série recorrente */
  seriesId?: string
  /** Resumo legível da recorrência (ex.: "Semanal: Ter, Qua · até 16/03/2027") */
  recurrenceLabel?: string
  /** Regra estruturada da recorrência (para exibir e editar no modal) */
  recurrenceRule?: RecurrenceRule
  /** Convidados importados do Google Calendar */
  attendees?: string[]
  /** Data de término (YYYY-MM-DD) quando um evento cruza a meia-noite para o dia seguinte */
  endDate?: string
  /** Cor herdada opcional (ex.: cor do evento ou da agenda do Google Calendar) */
  color?: string
  /** Subtarefas / passos internos de uma tarefa */
  subtasks?: BulletSubtask[]
  /** Data para a qual a tarefa foi agendada (<) ou migrada (>) */
  scheduledTo?: string
  /** ID da cópia criada no dia destino ao migrar (permite desfazer com 1 clique) */
  migratedToId?: string
  /** Evento: horário "HH:MM" de início e de fim. Sem horário = dia inteiro. */
  time?: string
  endTime?: string
  /** Momento (ms) da última alteração. */
  updatedAt?: number
  /** Google Agenda: id do evento lá. */
  gcalId?: string
  /** Google Agenda: id da agenda de origem (ex.: "primary" ou id de agenda secundária). */
  gcalCalendarId?: string
  /** Google Agenda: mudou aqui e ainda não foi enviado (ver src/google/track.ts). */
  gcalDirty?: boolean
  /**
   * Muda a cada escrita do sincronizador. O Dexie só passa ao "hook" os campos
   * que mudaram de valor; este sempre muda, então o hook sabe que não foi você.
   */
  gcalSync?: string
}

export type DailyMood = 'great' | 'good' | 'ok' | 'low'

export interface DailyReflection {
  /** Data local no formato YYYY-MM-DD */
  id: string
  morning?: string
  evening?: string
  mood?: DailyMood
  updatedAt: number
}

export interface Note {
  id: string
  title: string
  content: string
  topicId?: string
  pinned?: boolean
  /** Cor de fundo ("papel") opcional da nota */
  color?: string
  createdAt: number
  updatedAt: number
}

export type TrackCategory = 'lofi' | 'study' | 'energy' | 'podcast' | 'other'

export interface YouTubeTrack {
  id: string
  url: string
  title: string
  category?: TrackCategory
  topicId?: string
  favorite?: boolean
  isDefault?: boolean
  lastUsedAt: number
}

export type FocusRating = 'focused' | 'ok' | 'distracted'

export interface FocusSession {
  id: string
  topicId?: string
  label: string
  youtubeUrl?: string
  startedAt: number
  durationSec: number
  date: string
  rating?: FocusRating
  note?: string
}

/** Tipos de janela que podem ser colocadas no espaço de trabalho. */
export type WindowKind =
  | 'today'
  | 'calendar'
  | 'habits'
  | 'journal'
  | 'notes'
  | 'focus'
  | 'youtube'
  | 'stats'
  | 'topics'

export interface WindowInstance {
  id: string
  kind: WindowKind
  /** Configuração própria da janela (ex.: tópico filtrado, nota aberta). */
  config?: Record<string, unknown>
}

export interface GridItem {
  i: string
  x: number
  y: number
  w: number
  h: number
  minW?: number
  minH?: number
  maxH?: number
}

/** Um espaço de trabalho = um conjunto de janelas e suas posições na grade. */
export interface Workspace {
  id: string
  name: string
  order: number
  windows: WindowInstance[]
  layout: GridItem[]
  /** 'free' = fica onde você soltar; 'auto' = janelas sobem e se empilham sozinhas */
  snap: 'free' | 'auto'
  locked: boolean
}

export const db = new Dexie('BulletPointDB') as Dexie & {
  workspaces: EntityTable<Workspace, 'id'>
  topics: EntityTable<Topic, 'id'>
  habits: EntityTable<Habit, 'id'>
  habitLogs: EntityTable<HabitLog, 'id'>
  bullets: EntityTable<Bullet, 'id'>
  notes: EntityTable<Note, 'id'>
  focusSessions: EntityTable<FocusSession, 'id'>
  youtubeTracks: EntityTable<YouTubeTrack, 'id'>
  dailyReflections: EntityTable<DailyReflection, 'id'>
}

// Apenas campos indexados aparecem aqui (os demais são salvos normalmente).
db.version(1).stores({
  topics: 'id, name',
  habits: 'id, topicId',
  habitLogs: 'id, habitId, date, [habitId+date]',
  bullets: 'id, date, topicId, status',
  notes: 'id, topicId, updatedAt',
  focusSessions: 'id, topicId, date, startedAt',
  workspaces: 'id, order',
})
// v2: Google Agenda (achar o bullet pelo id do evento no Google).
db.version(2).stores({
  bullets: 'id, date, topicId, status, gcalId',
})
// v3: Memória de músicas/playlists do YouTube sincronizada na nuvem.
db.version(3).stores({
  youtubeTracks: 'id, url, topicId, lastUsedAt',
})
// v4: Reflexão diária AM/PM e humor do dia sincronizados na nuvem.
db.version(4).stores({
  dailyReflections: 'id',
})

// Em desenvolvimento, permite inspecionar o banco pelo console do navegador: `db.habits.toArray()`
if (import.meta.env.DEV) (globalThis as Record<string, unknown>).db = db

export const TABLES = [
  'workspaces',
  'topics',
  'habits',
  'habitLogs',
  'bullets',
  'notes',
  'focusSessions',
  'youtubeTracks',
  'dailyReflections',
] as const
export type TableName = (typeof TABLES)[number]
