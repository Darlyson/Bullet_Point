import { useSyncExternalStore } from 'react'
import { db, type Bullet, type Habit, type Note } from '../db/db'

export type TrackedTable = 'bullets' | 'notes' | 'habits'

export interface TrashItem {
  /** ID único na lixeira (permite restaurar/excluir novamente sem colisão) */
  trashId: string
  table: TrackedTable
  itemId: string
  title: string
  subtitle?: string
  payload: Bullet | Note | Habit
  deletedAt: number
}

interface MutationOp {
  table: TrackedTable
  kind: 'create' | 'update' | 'delete'
  id: string
  before?: Record<string, unknown>
  after?: Record<string, unknown>
  label: string
}

interface HistoryEntry {
  label: string
  ops: MutationOp[]
}

const TRASH_KEY = 'bp-trash-v1'
const TRASH_MAX_ITEMS = 250
const TRASH_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000 // 30 dias
const HISTORY_MAX = 60

// ---------- Lixeira (localStorage + subscription reativa) ----------

let trashCache: TrashItem[] | null = null
const trashListeners = new Set<() => void>()

function loadTrash(): TrashItem[] {
  if (trashCache) return trashCache
  try {
    const raw = localStorage.getItem(TRASH_KEY)
    const parsed = raw ? (JSON.parse(raw) as TrashItem[]) : []
    const cutoff = Date.now() - TRASH_MAX_AGE_MS
    trashCache = Array.isArray(parsed)
      ? parsed.filter((x) => x && typeof x.deletedAt === 'number' && x.deletedAt >= cutoff).slice(0, TRASH_MAX_ITEMS)
      : []
  } catch {
    trashCache = []
  }
  return trashCache
}

function saveTrash(next: TrashItem[]) {
  trashCache = next.slice(0, TRASH_MAX_ITEMS)
  try {
    localStorage.setItem(TRASH_KEY, JSON.stringify(trashCache))
  } catch {
    /* quota cheia: mantém em memória */
  }
  trashListeners.forEach((l) => l())
}

function subscribeTrash(cb: () => void) {
  trashListeners.add(cb)
  return () => {
    trashListeners.delete(cb)
  }
}

export function listTrash(): TrashItem[] {
  return loadTrash()
}

export function useTrash(): TrashItem[] {
  return useSyncExternalStore(subscribeTrash, loadTrash, loadTrash)
}

function describeRecord(table: TrackedTable, rec: Record<string, unknown>): { title: string; subtitle?: string } {
  if (table === 'bullets') {
    const b = rec as unknown as Bullet
    const typeLbl = b.type === 'event' ? 'Evento' : b.type === 'note' ? 'Nota rápida' : 'Tarefa'
    const timePart = b.time ? ` · ${b.time}${b.endTime ? `–${b.endTime}` : ''}` : ''
    return {
      title: b.text || '(sem título)',
      subtitle: `${typeLbl} · ${b.date}${timePart}`,
    }
  }
  if (table === 'notes') {
    const n = rec as unknown as Note
    return {
      title: n.title || 'Nota sem título',
      subtitle: 'Nota',
    }
  }
  const h = rec as unknown as Habit
  return {
    title: h.name || 'Hábito',
    subtitle: 'Hábito',
  }
}

function pushToTrash(table: TrackedTable, rec: Record<string, unknown>) {
  const id = String(rec.id ?? '')
  if (!id) return
  const { title, subtitle } = describeRecord(table, rec)
  const item: TrashItem = {
    trashId: `${table}:${id}:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`,
    table,
    itemId: id,
    title,
    subtitle,
    payload: structuredClone(rec) as unknown as Bullet | Note | Habit,
    deletedAt: Date.now(),
  }
  const cur = loadTrash().filter((x) => !(x.table === table && x.itemId === id))
  saveTrash([item, ...cur])
}

function removeFromTrashByItem(table: TrackedTable, itemId: string) {
  const cur = loadTrash()
  const next = cur.filter((x) => !(x.table === table && x.itemId === itemId))
  if (next.length !== cur.length) saveTrash(next)
}

export async function restoreTrashItem(trashId: string): Promise<boolean> {
  const item = loadTrash().find((x) => x.trashId === trashId)
  if (!item) return false
  await runWithoutHistory(async () => {
    if (item.table === 'bullets') await db.bullets.put(item.payload as Bullet)
    else if (item.table === 'notes') await db.notes.put(item.payload as Note)
    else if (item.table === 'habits') await db.habits.put(item.payload as Habit)
  })
  saveTrash(loadTrash().filter((x) => x.trashId !== trashId))
  emitToast(`↩ Restaurado: "${item.title.slice(0, 36)}"`)
  return true
}

export function deleteTrashItemPermanently(trashId: string) {
  saveTrash(loadTrash().filter((x) => x.trashId !== trashId))
}

export function emptyTrash() {
  saveTrash([])
}

// ---------- Pilha de Undo / Redo (Ctrl+Z / Ctrl+Y) ----------

let pauseDepth = 0
let undoStack: HistoryEntry[] = []
let redoStack: HistoryEntry[] = []
let pendingOps: MutationOp[] = []
let flushTimer: number | null = null

const historyListeners = new Set<() => void>()
let historySnapshot = { canUndo: false, canRedo: false, undoLabel: '', redoLabel: '' }

function notifyHistory() {
  historySnapshot = {
    canUndo: undoStack.length > 0,
    canRedo: redoStack.length > 0,
    undoLabel: undoStack[undoStack.length - 1]?.label ?? '',
    redoLabel: redoStack[redoStack.length - 1]?.label ?? '',
  }
  historyListeners.forEach((l) => l())
}

function subscribeHistory(cb: () => void) {
  historyListeners.add(cb)
  return () => {
    historyListeners.delete(cb)
  }
}

export function useHistoryState() {
  return useSyncExternalStore(subscribeHistory, () => historySnapshot, () => historySnapshot)
}

function emitToast(message: string) {
  window.dispatchEvent(new CustomEvent<string>('bp-history-toast', { detail: message }))
}

export function onHistoryToast(cb: (message: string) => void): () => void {
  const handler = (e: Event) => cb((e as CustomEvent<string>).detail)
  window.addEventListener('bp-history-toast', handler)
  return () => window.removeEventListener('bp-history-toast', handler)
}

/** Executa uma rotina (ex.: Sync Google/Supabase ou Undo/Redo) sem gravar no histórico nem na Lixeira. */
export async function runWithoutHistory<T>(fn: () => Promise<T>): Promise<T> {
  pauseDepth++
  try {
    return await fn()
  } finally {
    pauseDepth = Math.max(0, pauseDepth - 1)
  }
}

function summarizeBatch(ops: MutationOp[]): string {
  if (ops.length === 0) return 'Alteração'
  if (ops.length === 1) return ops[0].label
  const first = ops[0]
  const verb = first.kind === 'create' ? 'Criados' : first.kind === 'delete' ? 'Excluídos' : 'Editados'
  return `${verb} ${ops.length} itens`
}

function flushPendingOps() {
  if (flushTimer !== null) {
    window.clearTimeout(flushTimer)
    flushTimer = null
  }
  if (pendingOps.length === 0) return
  const ops = pendingOps
  pendingOps = []
  undoStack.push({ label: summarizeBatch(ops), ops })
  if (undoStack.length > HISTORY_MAX) undoStack = undoStack.slice(-HISTORY_MAX)
  redoStack = []
  notifyHistory()
}

function recordOp(op: MutationOp) {
  if (pauseDepth > 0) return
  pendingOps.push(op)
  if (flushTimer !== null) window.clearTimeout(flushTimer)
  flushTimer = window.setTimeout(flushPendingOps, 120)
}

async function applyRecord(table: TrackedTable, rec: Record<string, unknown>) {
  if (table === 'bullets') await db.bullets.put(rec as unknown as Bullet)
  else if (table === 'notes') await db.notes.put(rec as unknown as Note)
  else if (table === 'habits') await db.habits.put(rec as unknown as Habit)
}

async function deleteRecord(table: TrackedTable, id: string) {
  if (table === 'bullets') await db.bullets.delete(id)
  else if (table === 'notes') await db.notes.delete(id)
  else if (table === 'habits') await db.habits.delete(id)
}

export async function undo(): Promise<boolean> {
  flushPendingOps()
  const entry = undoStack.pop()
  if (!entry) return false
  redoStack.push(entry)
  notifyHistory()

  await runWithoutHistory(async () => {
    for (let i = entry.ops.length - 1; i >= 0; i--) {
      const op = entry.ops[i]
      if (op.kind === 'create') {
        await deleteRecord(op.table, op.id)
      } else if (op.kind === 'delete' && op.before) {
        await applyRecord(op.table, op.before)
        removeFromTrashByItem(op.table, op.id)
      } else if (op.kind === 'update' && op.before) {
        await applyRecord(op.table, op.before)
      }
    }
  })

  emitToast(`↩ Desfeito: ${entry.label}`)
  return true
}

export async function redo(): Promise<boolean> {
  flushPendingOps()
  const entry = redoStack.pop()
  if (!entry) return false
  undoStack.push(entry)
  notifyHistory()

  await runWithoutHistory(async () => {
    for (const op of entry.ops) {
      if (op.kind === 'create' && op.after) {
        await applyRecord(op.table, op.after)
      } else if (op.kind === 'delete') {
        await deleteRecord(op.table, op.id)
        if (op.before) pushToTrash(op.table, op.before)
      } else if (op.kind === 'update' && op.after) {
        await applyRecord(op.table, op.after)
      }
    }
  })

  emitToast(`↪ Refeito: ${entry.label}`)
  return true
}

// ---------- Hooks globais no Dexie (instala 1x no boot) ----------

let hooksInstalled = false

function attachTableHooks(table: TrackedTable) {
  const tbl = db[table]

  tbl.hook('creating', function (_primKey, obj) {
    if (pauseDepth > 0) return
    const rec = structuredClone(obj) as unknown as Record<string, unknown>
    const { title } = describeRecord(table, rec)
    recordOp({
      table,
      kind: 'create',
      id: String(rec.id ?? ''),
      after: rec,
      label: `Criar "${title.slice(0, 32)}"`,
    })
  })

  tbl.hook('updating', function (mods, primKey, obj) {
    if (pauseDepth > 0) return
    const before = structuredClone(obj) as unknown as Record<string, unknown>
    const after = { ...before, ...(mods as Record<string, unknown>) }
    // Ignora updates que não mudam nada relevante
    if (JSON.stringify(before) === JSON.stringify(after)) return
    const { title } = describeRecord(table, after)
    recordOp({
      table,
      kind: 'update',
      id: String(primKey),
      before,
      after,
      label: `Editar "${title.slice(0, 32)}"`,
    })
  })

  tbl.hook('deleting', function (primKey, obj) {
    if (pauseDepth > 0) return
    if (!obj) return
    const before = structuredClone(obj) as unknown as Record<string, unknown>
    const { title } = describeRecord(table, before)
    pushToTrash(table, before)
    recordOp({
      table,
      kind: 'delete',
      id: String(primKey),
      before,
      label: `Excluir "${title.slice(0, 32)}"`,
    })
  })
}

export function installHistoryHooks() {
  if (hooksInstalled) return
  hooksInstalled = true
  attachTableHooks('bullets')
  attachTableHooks('notes')
  attachTableHooks('habits')
}
