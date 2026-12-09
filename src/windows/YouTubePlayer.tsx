import { useEffect, useRef, useState } from 'react'
import { extractYouTubeId } from '../lib/youtube'
import { onYouTubeControl } from '../lib/date'
import { TopicTag } from '../components/topics'
import type { Topic } from '../db/db'
import {
  IconCaptions,
  IconExitFullscreen,
  IconExternal,
  IconFullscreen,
  IconGlobe,
  IconNext,
  IconPause,
  IconPlay,
  IconPrev,
  IconRepeat,
  IconSettings,
  IconShuffle,
  IconSpeed,
  IconVideo,
  IconVolumeHigh,
  IconVolumeLow,
  IconVolumeMute,
} from './YouTubeIcons'

interface CaptionTrack {
  languageCode: string
  displayName?: string
  languageName?: string
}

interface TranslationLang {
  languageCode: string
  languageName?: string
}

const FALLBACK_TRANSLATE_LANGS: TranslationLang[] = [
  { languageCode: 'pt', languageName: 'Português' },
  { languageCode: 'en', languageName: 'Inglês' },
  { languageCode: 'es', languageName: 'Espanhol' },
  { languageCode: 'ja', languageName: 'Japonês' },
  { languageCode: 'fr', languageName: 'Francês' },
  { languageCode: 'de', languageName: 'Alemão' },
  { languageCode: 'it', languageName: 'Italiano' },
  { languageCode: 'ko', languageName: 'Coreano' },
]

interface YTPlayerInstance {
  playVideo: () => void
  pauseVideo: () => void
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void
  setVolume: (vol: number) => void
  getVolume: () => number
  mute: () => void
  unMute: () => void
  isMuted: () => boolean
  getCurrentTime: () => number
  getDuration: () => number
  getPlayerState: () => number
  getPlaybackRate?: () => number
  setPlaybackRate?: (rate: number) => void
  getAvailablePlaybackRates?: () => number[]
  setLoop?: (loop: boolean) => void
  setShuffle?: (shuffle: boolean) => void
  loadModule?: (module: string) => void
  unloadModule?: (module: string) => void
  getOption?: (module: string, option: string) => unknown
  setOption?: (module: string, option: string, value: unknown) => void
  getVideoData?: () => { video_id?: string; title?: string }
  destroy: () => void
}

interface YTGlobal {
  Player: new (
    el: HTMLElement,
    opts: {
      videoId?: string
      playerVars?: Record<string, string | number>
      events?: {
        onReady?: () => void
        onStateChange?: (e: { data: number }) => void
      }
    },
  ) => YTPlayerInstance
}

declare global {
  interface Window {
    YT?: YTGlobal
    onYouTubeIframeAPIReady?: () => void
  }
}

let ytApiPromise: Promise<YTGlobal> | null = null

function loadYouTubeIframeApi(): Promise<YTGlobal> {
  if (window.YT?.Player) return Promise.resolve(window.YT)
  if (ytApiPromise) return ytApiPromise

  ytApiPromise = new Promise<YTGlobal>((resolve) => {
    const prev = window.onYouTubeIframeAPIReady
    window.onYouTubeIframeAPIReady = () => {
      prev?.()
      if (window.YT) resolve(window.YT)
    }
    if (!document.querySelector('script[src="https://www.youtube.com/iframe_api"]')) {
      const s = document.createElement('script')
      s.src = 'https://www.youtube.com/iframe_api'
      s.async = true
      document.head.appendChild(s)
    }
  })
  return ytApiPromise
}

const VOL_KEY = 'bp-yt-volume'

function loadSavedVolume(): number {
  const raw = Number(localStorage.getItem(VOL_KEY))
  return Number.isFinite(raw) && raw >= 0 && raw <= 100 ? raw : 80
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00'
  const total = Math.floor(sec)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  return `${m}:${String(s).padStart(2, '0')}`
}

export interface YouTubePlayerHandle {
  togglePlay: () => void
  toggleMute: () => void
}

interface Props {
  url: string
  audioOnly: boolean
  autoplay?: boolean
  trackTitle?: string
  categoryIcon?: string
  categoryLabel?: string
  topic?: Topic
  thumb?: string | null
  onExitAudioOnly?: () => void
  onPrev: () => void
  onNext: () => void
  onVideoChange?: (videoId: string, title?: string) => void
  onPlaybackChange?: (info: { playing: boolean; muted: boolean; currentTime: number; duration: number }) => void
  handleRef?: React.MutableRefObject<YouTubePlayerHandle | null>
}

export function YouTubePlayer({
  url,
  audioOnly,
  autoplay = false,
  trackTitle,
  categoryIcon = '🎵',
  categoryLabel = 'Áudio',
  topic,
  thumb,
  onExitAudioOnly,
  onPrev,
  onNext,
  onVideoChange,
  onPlaybackChange,
  handleRef,
}: Props) {
  const stageRef = useRef<HTMLDivElement>(null)
  const hostRef = useRef<HTMLDivElement>(null)
  const playerRef = useRef<YTPlayerInstance | null>(null)
  const seekingRef = useRef(false)

  const [ready, setReady] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [hasStarted, setHasStarted] = useState(false)
  const [activeVid, setActiveVid] = useState<string | null>(null)
  const [posterFallback, setPosterFallback] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [volume, setVolume] = useState<number>(loadSavedVolume)
  const [muted, setMuted] = useState(false)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [menuTab, setMenuTab] = useState<'main' | 'speed' | 'captions' | 'translate'>('main')
  const [playbackRate, setPlaybackRate] = useState(1)
  const [availableRates, setAvailableRates] = useState<number[]>([0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2])
  const [loop, setLoop] = useState(false)
  const [shuffle, setShuffle] = useState(false)
  const [captionsOn, setCaptionsOn] = useState(false)
  const [captionTracks, setCaptionTracks] = useState<CaptionTrack[]>([])
  const [activeCaptionLang, setActiveCaptionLang] = useState<string>('')
  const [translateLang, setTranslateLang] = useState<string>('')
  const [translateLangs, setTranslateLangs] = useState<TranslationLang[]>(FALLBACK_TRANSLATE_LANGS)
  const [volHud, setVolHud] = useState<string | null>(null)
  const volHudTimerRef = useRef<number | null>(null)

  const loopRef = useRef(loop)
  const onVideoChangeRef = useRef(onVideoChange)
  const onPlaybackChangeRef = useRef(onPlaybackChange)
  const onNextRef = useRef(onNext)

  useEffect(() => {
    loopRef.current = loop
    onVideoChangeRef.current = onVideoChange
    onPlaybackChangeRef.current = onPlaybackChange
    onNextRef.current = onNext
  })

  const { id: videoId, list: listId } = extractYouTubeId(url)

  useEffect(() => {
    const onFs = () => setIsFullscreen(document.fullscreenElement === stageRef.current)
    document.addEventListener('fullscreenchange', onFs)
    return () => {
      document.removeEventListener('fullscreenchange', onFs)
      if (volHudTimerRef.current) window.clearTimeout(volHudTimerRef.current)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    setReady(false)
    setPlaying(false)
    setHasStarted(false)
    setActiveVid(videoId)
    setPosterFallback(false)
    setCurrentTime(0)
    setDuration(0)

    if (!videoId && !listId) return

    void loadYouTubeIframeApi().then((YT) => {
      if (cancelled || !hostRef.current) return

      // Cria um nó filho fresco para o YT.Player substituir pelo <iframe>
      hostRef.current.innerHTML = ''
      const mountEl = document.createElement('div')
      hostRef.current.appendChild(mountEl)

      const playerVars: Record<string, string | number> = {
        controls: 0,
        disablekb: 1,
        fs: 0,
        iv_load_policy: 3,
        rel: 0,
        playsinline: 1,
        modestbranding: 1,
        enablejsapi: 1,
        autoplay: autoplay ? 1 : 0,
        origin: window.location.origin,
      }
      if (listId) {
        playerVars.listType = 'playlist'
        playerVars.list = listId
      }

      const instance = new YT.Player(mountEl, {
        videoId: videoId ?? undefined,
        playerVars,
        events: {
          onReady: () => {
            if (cancelled) return
            playerRef.current = instance
            setReady(true)
            const vol = loadSavedVolume()
            instance.setVolume(vol)
            setVolume(vol)
            setMuted(instance.isMuted())
            setDuration(instance.getDuration() || 0)
            const data = instance.getVideoData?.()
            if (data?.video_id) {
              setActiveVid(data.video_id)
              onVideoChangeRef.current?.(data.video_id, data.title)
            }
            const rates = instance.getAvailablePlaybackRates?.()
            if (rates && rates.length > 0) setAvailableRates(rates)
            const curRate = instance.getPlaybackRate?.()
            if (curRate) setPlaybackRate(curRate)
          },
          onStateChange: (e) => {
            if (cancelled) return
            // -1 unstarted, 0 ended, 1 playing, 2 paused, 3 buffering, 5 cued
            const isNowPlaying = e.data === 1 || e.data === 3
            setPlaying(isNowPlaying)
            if (e.data === 1) setHasStarted(true)
            setDuration(instance.getDuration() || 0)
            const data = instance.getVideoData?.()
            if (data?.video_id) {
              setActiveVid(data.video_id)
              onVideoChangeRef.current?.(data.video_id, data.title)
            }
            if (e.data === 1) {
              const rates = instance.getAvailablePlaybackRates?.()
              if (rates && rates.length > 0) setAvailableRates(rates)
              try {
                const tracks = instance.getOption?.('captions', 'tracklist') as CaptionTrack[] | undefined
                if (Array.isArray(tracks)) setCaptionTracks(tracks)
              } catch {
                /* sem legendas */
              }
            }
            if (e.data === 0) {
              if (loopRef.current) {
                instance.seekTo(0, true)
                instance.playVideo()
                setPlaying(true)
              } else if (!listId) {
                setPlaying(false)
              }
            }
          },
        },
      })
      playerRef.current = instance
    })

    return () => {
      cancelled = true
      try {
        playerRef.current?.destroy()
      } catch {
        /* ignora erro ao desmontar */
      }
      playerRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoId, listId])

  // Atualiza barra de progresso enquanto toca
  useEffect(() => {
    if (!ready) return
    const tick = () => {
      const p = playerRef.current
      if (!p || seekingRef.current) return
      try {
        const cur = p.getCurrentTime() || 0
        const dur = p.getDuration() || 0
        setCurrentTime(cur)
        if (dur > 0) setDuration(dur)
        onPlaybackChangeRef.current?.({
          playing,
          muted: p.isMuted(),
          currentTime: cur,
          duration: dur,
        })
      } catch {
        /* player ainda inicializando */
      }
    }
    tick()
    if (!playing) return
    const timer = window.setInterval(tick, 500)
    return () => window.clearInterval(timer)
  }, [ready, playing])

  function togglePlay() {
    const p = playerRef.current
    if (!p || !ready) return
    if (playing) {
      p.pauseVideo()
      setPlaying(false)
    } else {
      p.playVideo()
      setPlaying(true)
    }
  }

  function flashVolumeHud(label: string) {
    setVolHud(label)
    if (volHudTimerRef.current) window.clearTimeout(volHudTimerRef.current)
    volHudTimerRef.current = window.setTimeout(() => setVolHud(null), 900)
  }

  function toggleMute() {
    const p = playerRef.current
    if (!p || !ready) return
    if (muted) {
      p.unMute()
      setMuted(false)
      flashVolumeHud(`${volume < 50 ? '🔉' : '🔊'} ${volume}%`)
    } else {
      p.mute()
      setMuted(true)
      flashVolumeHud('🔇 0%')
    }
  }

  function handleVolumeChange(val: number) {
    setVolume(val)
    localStorage.setItem(VOL_KEY, String(val))
    flashVolumeHud(`${val === 0 ? '🔇' : val < 50 ? '🔉' : '🔊'} ${val}%`)
    const p = playerRef.current
    if (!p || !ready) return
    p.setVolume(val)
    if (val === 0 && !muted) {
      p.mute()
      setMuted(true)
    } else if (val > 0 && muted) {
      p.unMute()
      setMuted(false)
    }
  }

  function handleSeekInput(val: number) {
    seekingRef.current = true
    setCurrentTime(val)
  }

  function handleSeekCommit(val: number) {
    seekingRef.current = false
    setCurrentTime(val)
    playerRef.current?.seekTo(val, true)
  }

  function handleSpeedChange(rate: number) {
    setPlaybackRate(rate)
    playerRef.current?.setPlaybackRate?.(rate)
    setMenuTab('main')
  }

  function handleToggleLoop() {
    const next = !loop
    setLoop(next)
    playerRef.current?.setLoop?.(next)
  }

  function handleToggleShuffle() {
    const next = !shuffle
    setShuffle(next)
    playerRef.current?.setShuffle?.(next)
  }

  function refreshCaptionTracks(): CaptionTrack[] {
    const p = playerRef.current
    if (!p) return []
    try {
      p.loadModule?.('captions')
      const tracks = p.getOption?.('captions', 'tracklist') as CaptionTrack[] | undefined
      const tLangs = p.getOption?.('captions', 'translationLanguages') as TranslationLang[] | undefined
      if (Array.isArray(tLangs) && tLangs.length > 0) {
        // Coloca Português, Inglês e Espanhol no topo para acesso rápido
        const priority = ['pt', 'en', 'es']
        const sorted = [...tLangs].sort((a, b) => {
          const ai = priority.indexOf(a.languageCode)
          const bi = priority.indexOf(b.languageCode)
          if (ai !== -1 || bi !== -1) return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi)
          return (a.languageName ?? a.languageCode).localeCompare(b.languageName ?? b.languageCode)
        })
        setTranslateLangs(sorted)
      }
      if (Array.isArray(tracks)) {
        setCaptionTracks(tracks)
        return tracks
      }
    } catch {
      /* ignora */
    }
    return captionTracks
  }

  function handleToggleCaptions() {
    const p = playerRef.current
    if (!p || !ready) return
    if (captionsOn) {
      p.unloadModule?.('captions')
      p.setOption?.('captions', 'track', {})
      setCaptionsOn(false)
      setActiveCaptionLang('')
      setTranslateLang('')
    } else {
      const tracks = refreshCaptionTracks()
      const preferred =
        tracks.find((t) => t.languageCode?.startsWith('pt')) ??
        tracks.find((t) => t.languageCode?.startsWith('en')) ??
        tracks[0]
      if (preferred) {
        p.setOption?.('captions', 'track', { languageCode: preferred.languageCode })
        setActiveCaptionLang(preferred.languageCode)
      }
      setCaptionsOn(true)
    }
  }

  function handleSelectCaption(langCode: string) {
    const p = playerRef.current
    if (!p || !ready) return
    if (!langCode) {
      p.unloadModule?.('captions')
      p.setOption?.('captions', 'track', {})
      setCaptionsOn(false)
      setActiveCaptionLang('')
      setTranslateLang('')
    } else {
      p.loadModule?.('captions')
      p.setOption?.('captions', 'track', { languageCode: langCode })
      setCaptionsOn(true)
      setActiveCaptionLang(langCode)
      setTranslateLang('')
    }
    setMenuTab('main')
  }

  function handleAutoTranslate(targetLang: string) {
    const p = playerRef.current
    if (!p || !ready) return
    const tracks = captionTracks.length > 0 ? captionTracks : refreshCaptionTracks()
    const base =
      tracks.find((t) => t.languageCode === activeCaptionLang) ??
      tracks.find((t) => t.languageCode?.startsWith('en')) ??
      tracks[0]
    p.loadModule?.('captions')
    p.setOption?.('captions', 'track', {
      ...(base ? { languageCode: base.languageCode } : {}),
      translationLanguage: { languageCode: targetLang },
    })
    if (base) setActiveCaptionLang(base.languageCode)
    setTranslateLang(targetLang)
    setCaptionsOn(true)
    setMenuTab('main')
  }

  async function handleOpenExternal() {
    setMenuOpen(false)
    setMenuTab('main')
    const curVid = playerRef.current?.getVideoData?.()?.video_id || videoId
    const tSec = Math.floor(currentTime)
    const target = curVid
      ? `https://www.youtube.com/watch?v=${curVid}${listId ? `&list=${listId}` : ''}${tSec > 5 ? `&t=${tSec}s` : ''}`
      : url
    if ('__TAURI_INTERNALS__' in window) {
      try {
        const { openUrl } = await import('@tauri-apps/plugin-opener')
        await openUrl(target)
        return
      } catch {
        /* fallback */
      }
    }
    window.open(target, '_blank', 'noopener,noreferrer')
  }

  function seekBy(delta: number) {
    const p = playerRef.current
    if (!p || !ready) return
    const dur = p.getDuration() || duration
    const cur = p.getCurrentTime() || currentTime
    const next = Math.max(0, dur > 0 ? Math.min(dur, cur + delta) : cur + delta)
    setCurrentTime(next)
    p.seekTo(next, true)
    flashVolumeHud(delta > 0 ? `⏩ +${delta}s` : `⏪ ${delta}s`)
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    const tag = (e.target as HTMLElement | null)?.tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
    if (e.ctrlKey || e.metaKey || e.altKey) return

    const key = e.key
    if (key === ' ' || key === 'k' || key === 'K') {
      e.preventDefault()
      togglePlay()
      flashVolumeHud(playing ? '⏸ Pausado' : '▶ Tocando')
    } else if (key === 'ArrowLeft' || key === 'j' || key === 'J') {
      e.preventDefault()
      seekBy(key === 'ArrowLeft' ? -5 : -10)
    } else if (key === 'ArrowRight' || key === 'l' || key === 'L') {
      e.preventDefault()
      seekBy(key === 'ArrowRight' ? 5 : 10)
    } else if (key === 'ArrowUp') {
      e.preventDefault()
      handleVolumeChange(Math.min(100, (muted ? 0 : volume) + 5))
    } else if (key === 'ArrowDown') {
      e.preventDefault()
      handleVolumeChange(Math.max(0, (muted ? 0 : volume) - 5))
    } else if (key === 'm' || key === 'M') {
      e.preventDefault()
      toggleMute()
    } else if ((key === 'f' || key === 'F') && !audioOnly) {
      e.preventDefault()
      toggleFullscreen()
    } else if ((key === 'c' || key === 'C') && !audioOnly) {
      e.preventDefault()
      handleToggleCaptions()
    } else if (key === 'N' && e.shiftKey) {
      e.preventDefault()
      onNext()
    } else if (key === 'P' && e.shiftKey) {
      e.preventDefault()
      onPrev()
    } else if (key === 'Escape' && menuOpen) {
      e.preventDefault()
      setMenuOpen(false)
      setMenuTab('main')
    }
  }

  function toggleFullscreen() {
    const el = stageRef.current
    if (!el) return
    if (document.fullscreenElement === el) {
      void document.exitFullscreen()
    } else {
      void el.requestFullscreen()
    }
  }

  useEffect(() => {
    if (!handleRef) return
    handleRef.current = { togglePlay, toggleMute }
  })

  // Responde a comandos play/pause vindos do módulo Foco (Foco ↔ YouTube)
  useEffect(() => {
    return onYouTubeControl((cmd) => {
      const p = playerRef.current
      if (!p) return
      try {
        if (cmd === 'play') {
          p.playVideo()
          setPlaying(true)
        } else {
          p.pauseVideo()
          setPlaying(false)
        }
      } catch {
        /* player ainda carregando */
      }
    })
  }, [])

  const isLive = playing && duration === 0
  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0
  const posterVid = activeVid || videoId
  const posterSrc = posterVid
    ? `https://i.ytimg.com/vi/${posterVid}/${posterFallback ? 'hqdefault' : 'maxresdefault'}.jpg`
    : null
  const activeCaptionLabel = !captionsOn
    ? 'Desativadas'
    : translateLang
      ? `Auto → ${translateLang.toUpperCase()}`
      : captionTracks.find((t) => t.languageCode === activeCaptionLang)?.displayName ||
        captionTracks.find((t) => t.languageCode === activeCaptionLang)?.languageName ||
        'Ativadas'

  const volIcon =
    muted || volume === 0 ? (
      <IconVolumeMute size={15} />
    ) : volume < 50 ? (
      <IconVolumeLow size={15} />
    ) : (
      <IconVolumeHigh size={15} />
    )

  return (
    <>
      {/* Modo Compacto / Só Áudio: mini-player completo com barra de progresso, volume e opções */}
      {audioOnly && (
        <div
          className="yt-mini-player"
          tabIndex={0}
          onKeyDown={handleKeyDown}
          title="Atalhos: Espaço (play/pause), ←/→ (±5s), ↑/↓ (volume), M (mudo)"
        >
          <div className="yt-mini-top">
            {thumb ? (
              <img src={thumb} alt="" className="yt-mini-thumb" />
            ) : (
              <div className="yt-mini-thumb placeholder">{categoryIcon}</div>
            )}
            <div className="yt-mini-meta">
              <strong className="yt-title">{trackTitle || 'Reproduzindo áudio…'}</strong>
              <div className="row tight small muted">
                <span>
                  {categoryIcon} {categoryLabel}
                </span>
                {topic && (
                  <>
                    <span>·</span>
                    <TopicTag topic={topic} />
                  </>
                )}
              </div>
            </div>
            {onExitAudioOnly && (
              <button
                type="button"
                className="chip yt-bar-btn"
                onClick={onExitAudioOnly}
                title="Voltar para o modo vídeo"
              >
                <IconVideo size={13} />
                <span>Vídeo</span>
              </button>
            )}
          </div>

          {/* Barra de decorrer do vídeo */}
          <div className="yt-mini-progress">
            {isLive ? (
              <span className="yt-live-pill">
                <span className="yt-live-dot" /> AO VIVO
              </span>
            ) : (
              <>
                <span className="yt-mini-time">{formatTime(currentTime)}</span>
                <div className="yt-seek-wrap" style={{ flex: 1 }}>
                  <div className="yt-seek-track">
                    <div className="yt-seek-fill" style={{ width: `${progressPct}%` }} />
                  </div>
                  <div className="yt-seek-thumb" style={{ left: `${progressPct}%` }} />
                  <input
                    type="range"
                    className="yt-seek-input"
                    min={0}
                    max={duration || 100}
                    step={0.5}
                    value={currentTime}
                    disabled={!ready || duration <= 0}
                    onChange={(e) => handleSeekInput(Number(e.target.value))}
                    onMouseUp={(e) => handleSeekCommit(Number((e.target as HTMLInputElement).value))}
                    onTouchEnd={(e) => handleSeekCommit(Number((e.target as HTMLInputElement).value))}
                    onKeyUp={(e) => handleSeekCommit(Number((e.target as HTMLInputElement).value))}
                    aria-label="Progresso do áudio"
                  />
                </div>
                <span className="yt-mini-time">{formatTime(duration)}</span>
              </>
            )}
          </div>

          {/* Controles + Volume + Opções (velocidade, repetir, aleatório, abrir no YouTube) */}
          <div className="yt-mini-controls">
            <div className="row tight">
              <button type="button" className="yt-mini-icon" title="Anterior (Shift+P)" onClick={onPrev}>
                <IconPrev size={15} />
              </button>
              <button
                type="button"
                className={`yt-mini-play ${playing ? 'playing' : ''}`}
                title={playing ? 'Pausar (Espaço)' : 'Tocar (Espaço)'}
                onClick={togglePlay}
              >
                {playing ? <IconPause size={15} /> : <IconPlay size={15} style={{ marginLeft: 2 }} />}
              </button>
              <button type="button" className="yt-mini-icon" title="Próxima (Shift+N)" onClick={onNext}>
                <IconNext size={15} />
              </button>
            </div>

            <div className="yt-vol-wrap">
              <button
                type="button"
                className="yt-mini-icon"
                onClick={toggleMute}
                title={muted || volume === 0 ? 'Ativar som (M)' : 'Silenciar (M)'}
              >
                {volIcon}
              </button>
              <input
                type="range"
                className="yt-vol-slider"
                min={0}
                max={100}
                value={muted ? 0 : volume}
                onChange={(e) => handleVolumeChange(Number(e.target.value))}
                aria-label="Volume"
                title={`Volume: ${muted ? 0 : volume}%`}
              />
              <span className="yt-mini-time" style={{ minWidth: 28, textAlign: 'right' }}>
                {muted ? 0 : volume}%
              </span>
            </div>

            <div className="row tight">
              <select
                className="yt-mini-speed"
                value={playbackRate}
                onChange={(e) => handleSpeedChange(Number(e.target.value))}
                title="Velocidade de reprodução"
                aria-label="Velocidade"
              >
                {availableRates.map((rate) => (
                  <option key={rate} value={rate}>
                    {rate}x
                  </option>
                ))}
              </select>
              <button
                type="button"
                className={`yt-mini-icon ${loop ? 'active' : ''}`}
                onClick={handleToggleLoop}
                title={loop ? 'Repetir: Ligado' : 'Repetir: Desligado'}
              >
                <IconRepeat size={14} />
              </button>
              {listId && (
                <button
                  type="button"
                  className={`yt-mini-icon ${shuffle ? 'active' : ''}`}
                  onClick={handleToggleShuffle}
                  title={shuffle ? 'Aleatório: Ligado' : 'Aleatório: Desligado'}
                >
                  <IconShuffle size={14} />
                </button>
              )}
              <button
                type="button"
                className="yt-mini-icon"
                onClick={() => void handleOpenExternal()}
                title="Abrir no YouTube (no segundo atual)"
              >
                <IconExternal size={14} />
              </button>
            </div>
          </div>
        </div>
      )}

      <div className={`yt-player-wrap ${audioOnly ? 'audio-only' : ''}`}>
      <div
        ref={stageRef}
        tabIndex={0}
        onKeyDown={handleKeyDown}
        className={`yt-stage ${!playing ? 'is-paused' : ''} ${isFullscreen ? 'is-fs' : ''} ${menuOpen ? 'menu-open' : ''}`}
      >
        <div ref={hostRef} className="yt-frame-host" />

        {/* Capa HD limpa apenas antes do primeiro play (ao pausar, mostra o frame real do vídeo) */}
        {posterSrc && (
          <img
            src={posterSrc}
            alt=""
            className={`yt-poster ${hasStarted ? 'hidden' : ''}`}
            onError={() => {
              if (!posterFallback) setPosterFallback(true)
            }}
            onLoad={(e) => {
              if (!posterFallback && e.currentTarget.naturalWidth <= 120) setPosterFallback(true)
            }}
          />
        )}

        {/* HUD temporário no topo mostrando a taxa de volume ao ajustar */}
        {volHud && <div className="yt-vol-hud">{volHud}</div>}

        {/* Camada transparente: bloqueia o hover lento do YouTube e faz play/pause no clique */}
        <div
          className="yt-click-shield"
          onClick={() => {
            if (menuOpen) {
              setMenuOpen(false)
              setMenuTab('main')
              return
            }
            togglePlay()
          }}
          title={playing ? 'Clique para pausar' : 'Clique para tocar'}
        >
          {!playing && (
            <span className="yt-center-play" aria-hidden="true">
              <IconPlay size={22} style={{ marginLeft: 3 }} />
            </span>
          )}
        </div>

        {/* Menu de configurações do player (⚙) */}
        {menuOpen && (
          <div className="yt-settings-menu" onClick={(e) => e.stopPropagation()}>
            {menuTab === 'main' && (
              <>
                <button type="button" className="yt-set-item" onClick={() => setMenuTab('speed')}>
                  <span className="yt-set-label">
                    <IconSpeed size={14} /> Velocidade
                  </span>
                  <span className="yt-set-val">{playbackRate === 1 ? 'Normal' : `${playbackRate}x`} ›</span>
                </button>
                <button
                  type="button"
                  className="yt-set-item"
                  onClick={() => {
                    refreshCaptionTracks()
                    setMenuTab('captions')
                  }}
                >
                  <span className="yt-set-label">
                    <IconCaptions size={14} /> Legendas
                  </span>
                  <span className="yt-set-val">{activeCaptionLabel} ›</span>
                </button>
                <button type="button" className="yt-set-item" onClick={handleToggleLoop}>
                  <span className="yt-set-label">
                    <IconRepeat size={14} /> Repetir
                  </span>
                  <span className={`yt-set-pill ${loop ? 'on' : ''}`}>{loop ? 'Ligado' : 'Desligado'}</span>
                </button>
                {listId && (
                  <button type="button" className="yt-set-item" onClick={handleToggleShuffle}>
                    <span className="yt-set-label">
                      <IconShuffle size={14} /> Aleatório
                    </span>
                    <span className={`yt-set-pill ${shuffle ? 'on' : ''}`}>{shuffle ? 'Ligado' : 'Desligado'}</span>
                  </button>
                )}
                <div className="yt-set-divider" />
                <button type="button" className="yt-set-item yt-set-link" onClick={() => void handleOpenExternal()}>
                  <span className="yt-set-label">
                    <IconExternal size={14} /> Abrir no YouTube
                  </span>
                  <span className="yt-set-val">Navegador</span>
                </button>
              </>
            )}

            {menuTab === 'speed' && (
              <>
                <button type="button" className="yt-set-back" onClick={() => setMenuTab('main')}>
                  ‹ Velocidade
                </button>
                <div className="yt-set-scroll">
                  {availableRates.map((rate) => (
                    <button
                      key={rate}
                      type="button"
                      className={`yt-set-item ${playbackRate === rate ? 'active' : ''}`}
                      onClick={() => handleSpeedChange(rate)}
                    >
                      <span>{rate === 1 ? 'Normal (1x)' : `${rate}x`}</span>
                      {playbackRate === rate && <span className="yt-set-check">✓</span>}
                    </button>
                  ))}
                </div>
              </>
            )}

            {menuTab === 'captions' && (
              <>
                <button type="button" className="yt-set-back" onClick={() => setMenuTab('main')}>
                  ‹ Legendas
                </button>
                <div className="yt-set-scroll">
                  <button
                    type="button"
                    className={`yt-set-item ${!captionsOn ? 'active' : ''}`}
                    onClick={() => handleSelectCaption('')}
                  >
                    <span>Desativadas</span>
                    {!captionsOn && <span className="yt-set-check">✓</span>}
                  </button>
                  <button
                    type="button"
                    className={`yt-set-item ${translateLang ? 'active' : ''}`}
                    onClick={() => {
                      refreshCaptionTracks()
                      setMenuTab('translate')
                    }}
                  >
                    <span className="yt-set-label">
                      <IconGlobe size={14} /> Traduzir automaticamente
                    </span>
                    <span className="yt-set-val">{translateLang ? translateLang.toUpperCase() : ''} ›</span>
                  </button>
                  {captionTracks.length === 0 ? (
                    <button
                      type="button"
                      className={`yt-set-item ${captionsOn && !translateLang ? 'active' : ''}`}
                      onClick={handleToggleCaptions}
                    >
                      <span>Ativar padrão</span>
                      {captionsOn && !translateLang && <span className="yt-set-check">✓</span>}
                    </button>
                  ) : (
                    captionTracks.map((t) => (
                      <button
                        key={t.languageCode}
                        type="button"
                        className={`yt-set-item ${captionsOn && !translateLang && activeCaptionLang === t.languageCode ? 'active' : ''}`}
                        onClick={() => handleSelectCaption(t.languageCode)}
                      >
                        <span>{t.displayName || t.languageName || t.languageCode}</span>
                        {captionsOn && !translateLang && activeCaptionLang === t.languageCode && (
                          <span className="yt-set-check">✓</span>
                        )}
                      </button>
                    ))
                  )}
                </div>
              </>
            )}

            {menuTab === 'translate' && (
              <>
                <button type="button" className="yt-set-back" onClick={() => setMenuTab('captions')}>
                  ‹ Traduzir para…
                </button>
                <div className="yt-set-scroll">
                  {translateLangs.map((lang) => (
                    <button
                      key={lang.languageCode}
                      type="button"
                      className={`yt-set-item ${translateLang === lang.languageCode ? 'active' : ''}`}
                      onClick={() => handleAutoTranslate(lang.languageCode)}
                    >
                      <span>{lang.languageName || lang.languageCode}</span>
                      {translateLang === lang.languageCode && <span className="yt-set-check">✓</span>}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {/* Controles próprios minimalistas com fade instantâneo (~0.14s) ao tirar o mouse */}
        <div className="yt-controls" onClick={(e) => e.stopPropagation()}>
          {!isLive && (
            <div className="yt-seek-wrap">
              <div className="yt-seek-track">
                <div className="yt-seek-fill" style={{ width: `${progressPct}%` }} />
              </div>
              <div className="yt-seek-thumb" style={{ left: `${progressPct}%` }} />
              <input
                type="range"
                className="yt-seek-input"
                min={0}
                max={duration || 100}
                step={0.5}
                value={currentTime}
                disabled={!ready || duration <= 0}
                onChange={(e) => handleSeekInput(Number(e.target.value))}
                onMouseUp={(e) => handleSeekCommit(Number((e.target as HTMLInputElement).value))}
                onTouchEnd={(e) => handleSeekCommit(Number((e.target as HTMLInputElement).value))}
                onKeyUp={(e) => handleSeekCommit(Number((e.target as HTMLInputElement).value))}
                aria-label="Progresso do vídeo"
              />
            </div>
          )}

          <div className="yt-ctrl-row">
            <div className="yt-ctrl-left">
              <button type="button" className="yt-ctrl-btn" onClick={onPrev} title="Anterior (Shift+P)">
                <IconPrev size={15} />
              </button>
              <button
                type="button"
                className="yt-ctrl-btn yt-ctrl-play"
                onClick={togglePlay}
                title={playing ? 'Pausar (Espaço)' : 'Tocar (Espaço)'}
              >
                {playing ? <IconPause size={16} /> : <IconPlay size={16} />}
              </button>
              <button type="button" className="yt-ctrl-btn" onClick={onNext} title="Próxima (Shift+N)">
                <IconNext size={15} />
              </button>
              <span className="yt-ctrl-time">
                {isLive ? (
                  <span className="yt-live-pill">
                    <span className="yt-live-dot" /> AO VIVO
                  </span>
                ) : (
                  `${formatTime(currentTime)} / ${formatTime(duration)}`
                )}
              </span>
            </div>

            <div className="yt-ctrl-right">
              <div className="yt-vol-wrap">
                <button
                  type="button"
                  className="yt-ctrl-btn"
                  onClick={toggleMute}
                  title={muted || volume === 0 ? 'Ativar som (M)' : 'Silenciar (M)'}
                >
                  {volIcon}
                </button>
                <input
                  type="range"
                  className="yt-vol-slider"
                  min={0}
                  max={100}
                  value={muted ? 0 : volume}
                  onChange={(e) => handleVolumeChange(Number(e.target.value))}
                  aria-label="Volume"
                  title={`Volume: ${muted ? 0 : volume}%`}
                />
                <span className="yt-vol-pct">{muted ? 0 : volume}%</span>
              </div>
              <button
                type="button"
                className={`yt-ctrl-btn yt-ctrl-cc ${captionsOn ? 'active' : ''}`}
                onClick={handleToggleCaptions}
                title={captionsOn ? 'Desativar legendas (C)' : 'Ativar legendas (C)'}
              >
                CC
              </button>
              <button
                type="button"
                className={`yt-ctrl-btn ${menuOpen ? 'active' : ''}`}
                onClick={() => {
                  setMenuOpen((o) => !o)
                  setMenuTab('main')
                }}
                title="Configurações do player"
              >
                <IconSettings size={15} />
              </button>
              <button
                type="button"
                className="yt-ctrl-btn"
                onClick={toggleFullscreen}
                title={isFullscreen ? 'Sair da tela cheia (F)' : 'Tela cheia (F)'}
              >
                {isFullscreen ? <IconExitFullscreen size={15} /> : <IconFullscreen size={15} />}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
    </>
  )
}
