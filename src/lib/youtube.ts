import { db, type TrackCategory, type YouTubeTrack } from '../db/db'
import { uid } from './date'

/**
 * Converte links do YouTube (vídeo, shorts, live ou playlist) em URL de embed
 * e gerencia a memória de músicas/playlists no Dexie (sincronizada na nuvem
 * via Supabase) com cache leve em localStorage para leitura instantânea ao abrir.
 */

export function extractYouTubeId(input: string): { id: string | null; list: string | null } {
  if (!input?.trim()) return { id: null, list: null }
  let u: URL
  try {
    u = new URL(input.trim())
  } catch {
    return { id: null, list: null }
  }
  if (!/(^|\.)youtube\.com$|(^|\.)youtu\.be$|(^|\.)youtube-nocookie\.com$/.test(u.hostname)) {
    return { id: null, list: null }
  }

  const list = u.searchParams.get('list')
  let id: string | null = null

  if (u.hostname.endsWith('youtu.be')) {
    id = u.pathname.slice(1) || null
  } else if (/^\/(shorts|embed|live)\//.test(u.pathname)) {
    id = u.pathname.split('/')[2] || null
    if (id === 'videoseries') id = null
  } else {
    id = u.searchParams.get('v')
  }

  return { id, list }
}

export function toYouTubeEmbed(input: string): string | null {
  const { id, list } = extractYouTubeId(input)
  if (id) return `https://www.youtube.com/embed/${id}${list ? `?list=${list}` : ''}`
  if (list) return `https://www.youtube.com/embed/videoseries?list=${list}`
  return null
}

export function getYouTubeThumbnail(input: string): string | null {
  const { id } = extractYouTubeId(input)
  return id ? `https://i.ytimg.com/vi/${id}/mqdefault.jpg` : null
}

export type { TrackCategory }

export const TRACK_CATEGORIES: { id: TrackCategory; label: string; icon: string }[] = [
  { id: 'lofi', label: 'Lo-fi', icon: '🎧' },
  { id: 'study', label: 'Estudo', icon: '📚' },
  { id: 'energy', label: 'Energia', icon: '⚡' },
  { id: 'podcast', label: 'Podcast', icon: '🎙' },
  { id: 'other', label: 'Outros', icon: '🎵' },
]

export function categoryInfo(cat?: TrackCategory) {
  return TRACK_CATEGORIES.find((c) => c.id === cat) ?? TRACK_CATEGORIES[4]
}

export type SavedTrack = YouTubeTrack

const LIBRARY_KEY = 'bp-yt-library'
const MIGRATED_KEY = 'bp-yt-migrated-v3'

export function sortTracks(list: SavedTrack[]): SavedTrack[] {
  return [...list].sort(
    (a, b) =>
      Number(!!b.isDefault) - Number(!!a.isDefault) ||
      Number(!!b.favorite) - Number(!!a.favorite) ||
      b.lastUsedAt - a.lastUsedAt,
  )
}

export function loadYouTubeLibrary(): SavedTrack[] {
  try {
    const list = JSON.parse(localStorage.getItem(LIBRARY_KEY) ?? '[]') as SavedTrack[]
    return Array.isArray(list) ? sortTracks(list) : []
  } catch {
    return []
  }
}

export function cacheYouTubeLibrary(list: SavedTrack[]): SavedTrack[] {
  const sorted = sortTracks(list)
  try {
    localStorage.setItem(LIBRARY_KEY, JSON.stringify(sorted))
  } catch {
    /* quota cheia */
  }
  return sorted
}

/** Migra músicas antigas do localStorage para o Dexie (uma única vez) para sincronizar na nuvem. */
let migrationPromise: Promise<void> | null = null
export function ensureYouTubeTracksMigrated(): Promise<void> {
  if (migrationPromise) return migrationPromise
  migrationPromise = (async () => {
    if (localStorage.getItem(MIGRATED_KEY)) return
    const legacy = loadYouTubeLibrary()
    if (legacy.length > 0) {
      const existing = await db.youtubeTracks.toArray()
      const existingUrls = new Set(existing.map((t) => t.url))
      const toAdd: YouTubeTrack[] = legacy
        .filter((t) => t.url && !existingUrls.has(t.url))
        .map((t) => ({
          id: t.id || uid(),
          url: t.url,
          title: t.title || fallbackTitle(t.url),
          category: t.category ?? 'lofi',
          topicId: t.topicId || undefined,
          favorite: Boolean(t.favorite),
          isDefault: Boolean(t.isDefault),
          lastUsedAt: t.lastUsedAt || Date.now(),
        }))
      if (toAdd.length > 0) {
        await db.youtubeTracks.bulkPut(toAdd)
      }
    }
    localStorage.setItem(MIGRATED_KEY, '1')
  })()
  return migrationPromise
}

export function getDefaultYouTubeUrl(): string {
  const list = loadYouTubeLibrary()
  return list.find((t) => t.isDefault)?.url ?? ''
}

function fallbackTitle(url: string): string {
  try {
    const u = new URL(url)
    const v = u.searchParams.get('v') || u.pathname.split('/').filter(Boolean).pop() || url
    return `YouTube (${v.slice(0, 11)})`
  } catch {
    return url
  }
}

/** Busca o título real do vídeo/playlist no oEmbed público do YouTube. */
export async function fetchYouTubeTitle(url: string): Promise<string> {
  try {
    const res = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`)
    if (res.ok) {
      const data = (await res.json()) as { title?: string }
      if (data.title?.trim()) return data.title.trim()
    }
  } catch {
    /* sem rede ou playlist privada */
  }
  return fallbackTitle(url)
}

/** Registra ou atualiza uma música usada na memória (salva no Dexie → sincroniza na nuvem). */
export async function rememberYouTubeTrack(
  url: string,
  opts?: { title?: string; category?: TrackCategory; topicId?: string },
): Promise<SavedTrack[]> {
  const cleanUrl = url.trim()
  if (!toYouTubeEmbed(cleanUrl)) return sortTracks(await db.youtubeTracks.toArray())
  await ensureYouTubeTracksMigrated()
  const existing = await db.youtubeTracks.where('url').equals(cleanUrl).first()
  const now = Date.now()
  if (existing) {
    await db.youtubeTracks.update(existing.id, {
      title: opts?.title?.trim() || existing.title,
      category: opts?.category ?? existing.category,
      topicId: opts?.topicId !== undefined ? opts.topicId || undefined : existing.topicId,
      lastUsedAt: now,
    })
  } else {
    const count = await db.youtubeTracks.count()
    await db.youtubeTracks.add({
      id: uid(),
      url: cleanUrl,
      title: opts?.title?.trim() || fallbackTitle(cleanUrl),
      category: opts?.category ?? 'lofi',
      topicId: opts?.topicId || undefined,
      favorite: false,
      isDefault: count === 0,
      lastUsedAt: now,
    })
  }
  return cacheYouTubeLibrary(await db.youtubeTracks.toArray())
}

export async function updateTrackMeta(
  url: string,
  patch: { title?: string; category?: TrackCategory; topicId?: string },
): Promise<SavedTrack[]> {
  await ensureYouTubeTracksMigrated()
  const existing = await db.youtubeTracks.where('url').equals(url).first()
  if (existing) {
    await db.youtubeTracks.update(existing.id, {
      title: patch.title !== undefined ? patch.title.trim() || existing.title : existing.title,
      category: patch.category ?? existing.category,
      topicId: patch.topicId !== undefined ? patch.topicId || undefined : existing.topicId,
    })
  }
  return cacheYouTubeLibrary(await db.youtubeTracks.toArray())
}

export async function toggleFavoriteTrack(url: string): Promise<SavedTrack[]> {
  await ensureYouTubeTracksMigrated()
  const existing = await db.youtubeTracks.where('url').equals(url).first()
  if (existing) {
    await db.youtubeTracks.update(existing.id, { favorite: !existing.favorite })
  }
  return cacheYouTubeLibrary(await db.youtubeTracks.toArray())
}

export async function setDefaultTrack(url: string): Promise<SavedTrack[]> {
  await ensureYouTubeTracksMigrated()
  const all = await db.youtubeTracks.toArray()
  const target = all.find((t) => t.url === url)
  const already = Boolean(target?.isDefault)
  await db.transaction('rw', db.youtubeTracks, async () => {
    for (const t of all) {
      const nextDefault = t.url === url ? !already : false
      if (Boolean(t.isDefault) !== nextDefault) {
        await db.youtubeTracks.update(t.id, { isDefault: nextDefault })
      }
    }
  })
  return cacheYouTubeLibrary(await db.youtubeTracks.toArray())
}

export async function removeTrack(url: string): Promise<SavedTrack[]> {
  await ensureYouTubeTracksMigrated()
  const existing = await db.youtubeTracks.where('url').equals(url).first()
  if (existing) {
    await db.youtubeTracks.delete(existing.id)
  }
  return cacheYouTubeLibrary(await db.youtubeTracks.toArray())
}

export interface PlaylistItem {
  id: string
  title: string
  channel: string
  duration: string
}

const playlistCache = new Map<string, PlaylistItem[]>()

/** Carrega as faixas de uma playlist do YouTube (via comando Rust no desktop). */
export async function fetchYouTubePlaylist(listId: string): Promise<PlaylistItem[]> {
  if (!listId) return []
  const cached = playlistCache.get(listId)
  if (cached) return cached
  if (!('__TAURI_INTERNALS__' in window)) return []
  try {
    const { invoke } = await import('@tauri-apps/api/core')
    const items = await invoke<PlaylistItem[]>('youtube_playlist', { listId })
    if (Array.isArray(items) && items.length > 0) {
      playlistCache.set(listId, items)
    }
    return Array.isArray(items) ? items : []
  } catch {
    return []
  }
}
