import { useEffect, useSyncExternalStore } from 'react'
import { isDesktop } from '../lib/desktop'

export type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'installing'
  | 'uptodate'
  | 'error'

export interface UpdaterState {
  status: UpdateStatus
  version?: string
  notes?: string
  progress?: number
  error?: string
}

type PendingUpdate = Awaited<ReturnType<typeof import('@tauri-apps/plugin-updater')['check']>>

let state: UpdaterState = { status: 'idle' }
let pending: PendingUpdate = null
let autoChecked = false
const listeners = new Set<() => void>()

function setState(patch: Partial<UpdaterState>) {
  state = { ...state, ...patch }
  listeners.forEach((fn) => fn())
}

export async function checkForUpdates(opts?: { silent?: boolean }): Promise<void> {
  if (!isDesktop()) return
  if (state.status === 'checking' || state.status === 'downloading' || state.status === 'installing') return
  setState({ status: 'checking', error: undefined, progress: undefined })
  try {
    const { check } = await import('@tauri-apps/plugin-updater')
    const update = await check()
    if (update) {
      pending = update
      setState({
        status: 'available',
        version: update.version,
        notes: update.body ?? undefined,
        error: undefined,
      })
    } else {
      pending = null
      setState({
        status: opts?.silent ? 'idle' : 'uptodate',
        version: undefined,
        notes: undefined,
        error: undefined,
      })
    }
  } catch (err) {
    if (opts?.silent) {
      setState({ status: 'idle', error: undefined })
    } else {
      const msg = err instanceof Error ? err.message : String(err)
      setState({ status: 'error', error: msg })
    }
  }
}

export async function installPendingUpdate(): Promise<void> {
  if (!isDesktop() || !pending) return
  if (state.status === 'downloading' || state.status === 'installing') return
  setState({ status: 'downloading', progress: 0, error: undefined })
  try {
    let totalBytes = 0
    let downloaded = 0
    await pending.downloadAndInstall((event) => {
      if (event.event === 'Started') {
        totalBytes = event.data.contentLength ?? 0
        downloaded = 0
        setState({ status: 'downloading', progress: 0 })
      } else if (event.event === 'Progress') {
        downloaded += event.data.chunkLength
        const pct = totalBytes > 0 ? Math.min(99, Math.round((downloaded / totalBytes) * 100)) : undefined
        setState({ status: 'downloading', progress: pct })
      } else if (event.event === 'Finished') {
        setState({ status: 'installing', progress: 100 })
      }
    })
    const { relaunch } = await import('@tauri-apps/plugin-process')
    await relaunch()
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    setState({ status: 'error', error: msg })
  }
}

export function useUpdater(): UpdaterState {
  useEffect(() => {
    if (!isDesktop() || import.meta.env.DEV || autoChecked) return
    autoChecked = true
    const t = window.setTimeout(() => {
      void checkForUpdates({ silent: true })
    }, 8_000)
    return () => window.clearTimeout(t)
  }, [])

  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => {
        listeners.delete(cb)
      }
    },
    () => state,
  )
}
