/**
 * Converte um link do YouTube (vídeo, shorts, live ou playlist) em URL de embed
 * e gerencia a memória de músicas/vídeos salvos pelo usuário (histórico,
 * favoritos e música padrão ao abrir o app).
 */

export function toYouTubeEmbed(input: string): string | null {
  if (!input?.trim()) return null
  let u: URL
  try {
    u = new URL(input.trim())
  } catch {
    return null
  }
  if (!/(^|\.)youtube\.com$|(^|\.)youtu\.be$|(^|\.)youtube-nocookie\.com$/.test(u.hostname)) return null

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

  if (id) return `https://www.youtube.com/embed/${id}${list ? `?list=${list}` : ''}`
  if (list) return `https://www.youtube.com/embed/videoseries?list=${list}`
  return null
}

export interface SavedTrack {
  url: string
  title: string
  favorite?: boolean
  isDefault?: boolean
  lastUsedAt: number
}

const LIBRARY_KEY = 'bp-yt-library'

export function loadYouTubeLibrary(): SavedTrack[] {
  try {
    const list = JSON.parse(localStorage.getItem(LIBRARY_KEY) ?? '[]') as SavedTrack[]
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

function saveYouTubeLibrary(list: SavedTrack[]) {
  localStorage.setItem(LIBRARY_KEY, JSON.stringify(list))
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

/** Registra ou atualiza uma música usada na memória. */
export function rememberYouTubeTrack(url: string, title?: string): SavedTrack[] {
  const cleanUrl = url.trim()
  if (!toYouTubeEmbed(cleanUrl)) return loadYouTubeLibrary()
  const list = loadYouTubeLibrary()
  const existing = list.find((t) => t.url === cleanUrl)
  const now = Date.now()
  let next: SavedTrack[]
  if (existing) {
    next = list.map((t) =>
      t.url === cleanUrl ? { ...t, title: title?.trim() || t.title, lastUsedAt: now } : t,
    )
  } else {
    next = [
      {
        url: cleanUrl,
        title: title?.trim() || fallbackTitle(cleanUrl),
        favorite: false,
        isDefault: list.length === 0,
        lastUsedAt: now,
      },
      ...list,
    ]
  }
  next.sort((a, b) => Number(!!b.isDefault) - Number(!!a.isDefault) || Number(!!b.favorite) - Number(!!a.favorite) || b.lastUsedAt - a.lastUsedAt)
  saveYouTubeLibrary(next)
  return next
}

export function toggleFavoriteTrack(url: string): SavedTrack[] {
  const next = loadYouTubeLibrary().map((t) => (t.url === url ? { ...t, favorite: !t.favorite } : t))
  next.sort((a, b) => Number(!!b.isDefault) - Number(!!a.isDefault) || Number(!!b.favorite) - Number(!!a.favorite) || b.lastUsedAt - a.lastUsedAt)
  saveYouTubeLibrary(next)
  return next
}

export function setDefaultTrack(url: string): SavedTrack[] {
  const cur = loadYouTubeLibrary()
  const already = cur.find((t) => t.url === url)?.isDefault
  const next = cur.map((t) => ({
    ...t,
    isDefault: t.url === url ? !already : false,
  }))
  next.sort((a, b) => Number(!!b.isDefault) - Number(!!a.isDefault) || Number(!!b.favorite) - Number(!!a.favorite) || b.lastUsedAt - a.lastUsedAt)
  saveYouTubeLibrary(next)
  return next
}

export function renameTrack(url: string, title: string): SavedTrack[] {
  const next = loadYouTubeLibrary().map((t) => (t.url === url ? { ...t, title: title.trim() || t.title } : t))
  saveYouTubeLibrary(next)
  return next
}

export function removeTrack(url: string): SavedTrack[] {
  const next = loadYouTubeLibrary().filter((t) => t.url !== url)
  saveYouTubeLibrary(next)
  return next
}
