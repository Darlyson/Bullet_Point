import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db'
import { useFocus } from '../focus/FocusContext'
import { TopicSelect, TopicTag, useTopics } from '../components/topics'
import { inTopic, useTopicFilter } from '../topics/context'
import { useSoftScroll } from '../lib/useSoftScroll'
import { YouTubePlayer, type YouTubePlayerHandle } from './YouTubePlayer'
import {
  IconClose,
  IconHeadphones,
  IconList,
  IconMusic,
  IconPlus,
  IconVideo,
  IconVolumeHigh,
} from './YouTubeIcons'
import {
  cacheYouTubeLibrary,
  categoryInfo,
  ensureYouTubeTracksMigrated,
  extractYouTubeId,
  fetchYouTubePlaylist,
  fetchYouTubeTitle,
  getYouTubeThumbnail,
  loadYouTubeLibrary,
  rememberYouTubeTrack,
  removeTrack,
  setDefaultTrack,
  sortTracks,
  toggleFavoriteTrack,
  toYouTubeEmbed,
  TRACK_CATEGORIES,
  updateTrackMeta,
  type PlaylistItem,
  type SavedTrack,
  type TrackCategory,
} from '../lib/youtube'
import type { WindowProps } from './types'

/**
 * Módulo ▶ YouTube (visual limpo estilo Lofi.co / mini-player):
 * - Barra de adicionar link recolhida no botão `＋` para dar máximo espaço ao vídeo
 * - Modo Compacto / Só Áudio (`🎧`): recolhe o vídeo sem interromper nem recarregar o som
 * - Pastas / categorias de humor (Lo-fi, Estudo, Energia, Podcast, Outros)
 * - Vínculo com Tópicos: filtra pelo tópico global e sugere a playlist do tópico ativo
 */
export default function YouTubeWindow({ win, setConfig }: WindowProps) {
  const { state, update } = useFocus()
  const filter = useTopicFilter().topicId
  const { byId } = useTopics()
  const memoryScrollRef = useSoftScroll<HTMLDivElement>(14)

  const audioOnly = Boolean(win.config?.audioOnly)
  const sidePanel = Boolean(win.config?.sidePanel) && !audioOnly
  const [sideTab, setSideTab] = useState<'queue' | 'memory'>('queue')
  const dbTracks = useLiveQuery(() => db.youtubeTracks.toArray(), [])
  const library: SavedTrack[] = dbTracks ? sortTracks(dbTracks) : loadYouTubeLibrary()
  const [showAdd, setShowAdd] = useState(() => !state.youtubeUrl && loadYouTubeLibrary().length === 0)

  // Migra biblioteca antiga do localStorage para o Dexie (nuvem) na primeira abertura
  useEffect(() => {
    void ensureYouTubeTracksMigrated()
  }, [])

  // Mantém cache local sincronizado para abertura instantânea da música padrão
  useEffect(() => {
    if (dbTracks) cacheYouTubeLibrary(dbTracks)
  }, [dbTracks])
  const [showMemory, setShowMemory] = useState(false)
  const [showQueue, setShowQueue] = useState(false)
  const [queue, setQueue] = useState<PlaylistItem[]>([])
  const [queueLoading, setQueueLoading] = useState(false)
  const [catFilter, setCatFilter] = useState<TrackCategory | 'all'>('all')
  const [ignoreTopicFilter, setIgnoreTopicFilter] = useState(false)

  // Campos do formulário de adicionar link
  const [draftUrl, setDraftUrl] = useState('')
  const [draftTitle, setDraftTitle] = useState('')
  const [draftCat, setDraftCat] = useState<TrackCategory>('lofi')
  const [draftTopic, setDraftTopic] = useState<string>()
  const addTopicId = draftTopic ?? filter

  // Edição rápida de um item salvo na memória
  const [editingUrl, setEditingUrl] = useState<string | null>(null)
  const [liveVideoId, setLiveVideoId] = useState<string | null>(null)
  const [userInitiated, setUserInitiated] = useState(false)
  const playerHandleRef = useRef<YouTubePlayerHandle | null>(null)

  const embed = toYouTubeEmbed(state.youtubeUrl)
  const { id: urlVideoId, list: currentListId } = extractYouTubeId(state.youtubeUrl)
  const currentVideoId = liveVideoId ?? urlVideoId
  const currentTrack = library.find((t) => t.url === state.youtubeUrl)
  const thumb = currentVideoId
    ? `https://i.ytimg.com/vi/${currentVideoId}/mqdefault.jpg`
    : getYouTubeThumbnail(state.youtubeUrl)

  useEffect(() => {
    setLiveVideoId(null)
  }, [state.youtubeUrl])

  useEffect(() => {
    let cancelled = false
    if (!currentListId) {
      setQueue([])
      setShowQueue(false)
      return
    }
    setQueueLoading(true)
    void fetchYouTubePlaylist(currentListId).then((items) => {
      if (!cancelled) {
        setQueue(items)
        setQueueLoading(false)
      }
    })
    return () => {
      cancelled = true
    }
  }, [currentListId])

  const queueIndex = currentVideoId
    ? queue.findIndex((q) => q.id === currentVideoId)
    : queue.length > 0
      ? 0
      : -1
  const currentQueueItem = queueIndex >= 0 ? queue[queueIndex] : undefined
  const nextQueueItem =
    queue.length > 1 && queueIndex >= 0 ? queue[(queueIndex + 1) % queue.length] : undefined

  function playFromQueue(item: PlaylistItem) {
    if (!currentListId) return
    setUserInitiated(true)
    const nextUrl = `https://www.youtube.com/watch?v=${item.id}&list=${currentListId}`
    update({ youtubeUrl: nextUrl })
  }

  const filteredTracks = library.filter((t) => {
    const matchCat = catFilter === 'all' || (t.category ?? 'other') === catFilter
    const matchTopic = !filter || ignoreTopicFilter || inTopic(t.topicId, filter)
    return matchCat && matchTopic
  })

  // Sugestão inteligente quando um tópico global está ativo e existe playlist vinculada a ele
  const topicTrackSuggestion =
    filter && currentTrack?.topicId !== filter
      ? library.find((t) => t.topicId === filter)
      : undefined
  const activeFilterTopic = filter ? byId.get(filter) : undefined

  async function playTrack(urlToOpen: string, opts?: { title?: string; category?: TrackCategory; topicId?: string }) {
    const clean = urlToOpen.trim()
    if (!clean) return
    setUserInitiated(true)
    update({ youtubeUrl: clean })
    if (toYouTubeEmbed(clean)) {
      await rememberYouTubeTrack(clean, opts)
      if (!opts?.title) {
        const fetched = await fetchYouTubeTitle(clean)
        await rememberYouTubeTrack(clean, { title: fetched })
      }
    }
  }

  async function handleAddSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!draftUrl.trim()) return
    await playTrack(draftUrl, {
      title: draftTitle.trim() || undefined,
      category: draftCat,
      topicId: addTopicId || undefined,
    })
    setDraftUrl('')
    setDraftTitle('')
    setShowAdd(false)
  }

  function stepTrack(delta: number) {
    if (currentListId && queue.length > 1) {
      const idx = queueIndex >= 0 ? queueIndex : 0
      const nextIdx = (idx + delta + queue.length) % queue.length
      playFromQueue(queue[nextIdx])
      return
    }
    const pool = filteredTracks.length > 0 ? filteredTracks : library
    if (pool.length === 0) return
    const idx = pool.findIndex((t) => t.url === state.youtubeUrl)
    const nextIdx = idx < 0 ? 0 : (idx + delta + pool.length) % pool.length
    const target = pool[nextIdx]
    void playTrack(target.url, { title: target.title })
  }

  const currentCat = categoryInfo(currentTrack?.category)
  const currentTopic = currentTrack?.topicId ? byId.get(currentTrack.topicId) : undefined

  const activeSideTab: 'queue' | 'memory' = currentListId ? sideTab : 'memory'

  const renderQueueList = () =>
    queueLoading ? (
      <p className="muted small" style={{ margin: '6px 0' }}>
        Carregando faixas da playlist…
      </p>
    ) : queue.length === 0 ? (
      <p className="muted small" style={{ margin: '6px 0' }}>
        Não foi possível listar esta playlist (ela pode ser privada ou mix dinâmico).
      </p>
    ) : (
      <ul className="plain yt-queue-list">
        {queue.map((item, idx) => {
          const isCurrent = idx === queueIndex
          const isNext = nextQueueItem?.id === item.id
          return (
            <li key={item.id} className={isCurrent ? 'active' : ''}>
              <button
                type="button"
                className="yt-queue-btn"
                onClick={() => playFromQueue(item)}
                title={`${item.title}${item.channel ? ` — ${item.channel}` : ''}`}
              >
                <span className={`yt-q-idx ${isCurrent ? 'playing' : ''}`}>
                  {isCurrent ? <IconVolumeHigh size={13} /> : String(idx + 1).padStart(2, '0')}
                </span>
                <img
                  src={`https://i.ytimg.com/vi/${item.id}/default.jpg`}
                  alt=""
                  className="yt-q-thumb"
                  loading="lazy"
                />
                <span className="yt-q-meta">
                  <span className="yt-title">{item.title}</span>
                  {item.channel && <small className="muted yt-title">{item.channel}</small>}
                </span>
                {isNext && <span className="yt-next-badge">A seguir</span>}
                {item.duration && <small className="muted yt-q-dur">{item.duration}</small>}
              </button>
            </li>
          )
        })}
      </ul>
    )

  const renderAddForm = () => (
    <form className="yt-add-panel" onSubmit={handleAddSubmit}>
      <div className="row tight">
        <input
          autoFocus
          placeholder="Cole o link do vídeo ou playlist…"
          value={draftUrl}
          onChange={(e) => setDraftUrl(e.target.value)}
        />
        <button type="submit" className="primary" disabled={!draftUrl.trim()}>
          Tocar
        </button>
      </div>
      <div className="row tight" style={{ flexWrap: 'wrap' }}>
        <input
          placeholder="Nome (opcional)"
          value={draftTitle}
          onChange={(e) => setDraftTitle(e.target.value)}
          style={{ flex: 1, minWidth: 95 }}
        />
        <select
          value={draftCat}
          onChange={(e) => setDraftCat(e.target.value as TrackCategory)}
          title="Categoria / humor"
        >
          {TRACK_CATEGORIES.map((c) => (
            <option key={c.id} value={c.id}>
              {c.icon} {c.label}
            </option>
          ))}
        </select>
        <TopicSelect value={addTopicId} onChange={setDraftTopic} />
      </div>
    </form>
  )

  const renderMemoryContent = () => (
    <>
      <div className="row between" style={{ flexWrap: 'wrap', gap: 5 }}>
        <div className="row tight" style={{ flexWrap: 'wrap' }}>
          <button
            type="button"
            className={`chip yt-cat-pill ${catFilter === 'all' ? 'active' : ''}`}
            onClick={() => setCatFilter('all')}
          >
            Todas ({library.length})
          </button>
          {TRACK_CATEGORIES.map((c) => {
            const count = library.filter((t) => (t.category ?? 'other') === c.id).length
            return (
              <button
                key={c.id}
                type="button"
                className={`chip yt-cat-pill ${catFilter === c.id ? 'active' : ''}`}
                onClick={() => setCatFilter(c.id)}
              >
                {c.icon} {c.label}
                {count > 0 ? ` (${count})` : ''}
              </button>
            )
          })}
        </div>
        {filter && (
          <button
            type="button"
            className={`chip yt-cat-pill ${!ignoreTopicFilter ? 'active' : ''}`}
            onClick={() => setIgnoreTopicFilter((v) => !v)}
            title="Alternar entre só o tópico filtrado ou todas as músicas"
          >
            {ignoreTopicFilter ? 'Todas' : 'Do tópico'}
          </button>
        )}
      </div>

      {filteredTracks.length === 0 ? (
        <p className="muted small" style={{ margin: '6px 0' }}>
          Nenhuma música nesta categoria. Clique em <strong>＋</strong> para adicionar uma.
        </p>
      ) : (
        <ul className="plain yt-memory-list">
          {filteredTracks.map((t) => {
            const c = categoryInfo(t.category)
            const topic = t.topicId ? byId.get(t.topicId) : undefined
            return (
              <li key={t.url} className={t.url === state.youtubeUrl ? 'active' : ''}>
                {editingUrl === t.url ? (
                  <TrackInlineEdit
                    track={t}
                    onSave={(patch) => {
                      void updateTrackMeta(t.url, patch)
                      setEditingUrl(null)
                    }}
                    onCancel={() => setEditingUrl(null)}
                  />
                ) : (
                  <>
                    <button
                      type="button"
                      className="yt-play-btn"
                      onClick={() => void playTrack(t.url, { title: t.title })}
                      title="Clique para tocar"
                    >
                      <span className="yt-icon">{t.url === state.youtubeUrl ? '🔊' : c.icon}</span>
                      <span className="yt-title">{t.title}</span>
                    </button>
                    <TopicTag topic={topic} />
                    <span className="row tight">
                      <button
                        type="button"
                        className={`icon-btn ghost ${t.isDefault ? 'on' : ''}`}
                        title={t.isDefault ? 'Música padrão (abre ao iniciar)' : 'Definir como música padrão'}
                        onClick={() => void setDefaultTrack(t.url)}
                      >
                        {t.isDefault ? '★' : '☆'}
                      </button>
                      <button
                        type="button"
                        className={`icon-btn ghost ${t.favorite ? 'on' : ''}`}
                        title={t.favorite ? 'Remover dos favoritos' : 'Fixar nos favoritos'}
                        onClick={() => void toggleFavoriteTrack(t.url)}
                      >
                        📌
                      </button>
                      <button
                        type="button"
                        className="icon-btn ghost"
                        title="Editar nome, categoria e tópico"
                        onClick={() => setEditingUrl(t.url)}
                      >
                        ✎
                      </button>
                      <button
                        type="button"
                        className="icon-btn ghost"
                        title="Remover da memória"
                        onClick={() => {
                          void removeTrack(t.url)
                          if (state.youtubeUrl === t.url) update({ youtubeUrl: '' })
                        }}
                      >
                        ✕
                      </button>
                    </span>
                  </>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </>
  )

  const sidePanelIcon = (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <line x1="15" y1="3" x2="15" y2="21" />
    </svg>
  )

  // MODO LATERAL (estilo Playlist do YouTube): vídeo 100% da altura à esquerda + fila/memória à direita
  if (sidePanel) {
    return (
      <div className="yt side-layout">
        <div className="yt-side-video">
          {embed ? (
            <YouTubePlayer
              url={state.youtubeUrl}
              audioOnly={false}
              autoplay={userInitiated}
              trackTitle={currentQueueItem?.title || currentTrack?.title}
              categoryIcon={currentCat.icon}
              categoryLabel={currentCat.label}
              topic={currentTopic}
              thumb={thumb}
              onExitAudioOnly={() => setConfig({ audioOnly: false })}
              onPrev={() => stepTrack(-1)}
              onNext={() => stepTrack(1)}
              onVideoChange={(vid) => setLiveVideoId(vid)}
              handleRef={playerHandleRef}
            />
          ) : (
            <div className="yt-empty muted" style={{ width: '100%' }}>
              <div className="stack" style={{ alignItems: 'center', gap: 8 }}>
                <span>{state.youtubeUrl ? 'Link do YouTube inválido.' : 'Nenhuma música selecionada.'}</span>
                <button type="button" className="primary" onClick={() => setShowAdd(true)}>
                  ＋ Adicionar música ou playlist
                </button>
              </div>
            </div>
          )}
        </div>

        <aside className="yt-side-panel">
          <div className="yt-side-head">
            <div className="yt-now-info">
              <span className="yt-now-badge" title={currentCat.label}>
                {currentTrack ? currentCat.icon : '▶'}
              </span>
              <span
                className="yt-now-title"
                title={currentQueueItem?.title || currentTrack?.title || state.youtubeUrl || 'YouTube'}
              >
                {currentQueueItem?.title || currentTrack?.title || 'YouTube'}
              </span>
            </div>
            <div className="row tight" style={{ flexShrink: 0 }}>
              <button
                type="button"
                className={`yt-mini-icon ${showAdd ? 'active' : ''}`}
                onClick={() => setShowAdd((s) => !s)}
                title="Adicionar vídeo ou playlist"
              >
                <IconPlus size={14} />
              </button>
              <button
                type="button"
                className="yt-mini-icon"
                onClick={() => setConfig({ audioOnly: true })}
                title="Modo compacto / só áudio"
              >
                <IconHeadphones size={14} />
              </button>
              <button
                type="button"
                className="yt-mini-icon active"
                onClick={() => setConfig({ sidePanel: false })}
                title="Voltar menu para o topo"
              >
                {sidePanelIcon}
              </button>
            </div>
          </div>

          {topicTrackSuggestion && activeFilterTopic && (
            <div className="yt-topic-suggest">
              <span className="dot" style={{ background: activeFilterTopic.color }} />
              <span className="yt-suggest-text">{topicTrackSuggestion.title}</span>
              <button
                type="button"
                className="chip active"
                style={{ padding: '2px 7px', fontSize: 11 }}
                onClick={() => void playTrack(topicTrackSuggestion.url, { title: topicTrackSuggestion.title })}
              >
                ▶
              </button>
            </div>
          )}

          {showAdd && renderAddForm()}

          <div className="focus-tabs" role="tablist" style={{ alignSelf: 'flex-start' }}>
            {currentListId && (
              <button
                type="button"
                role="tab"
                aria-selected={activeSideTab === 'queue'}
                className={`focus-tab ${activeSideTab === 'queue' ? 'active' : ''}`}
                onClick={() => setSideTab('queue')}
              >
                Fila ({queueLoading ? '…' : queue.length})
              </button>
            )}
            <button
              type="button"
              role="tab"
              aria-selected={activeSideTab === 'memory'}
              className={`focus-tab ${activeSideTab === 'memory' ? 'active' : ''}`}
              onClick={() => setSideTab('memory')}
            >
              Memória ({library.length})
            </button>
          </div>

          <div className="yt-side-scroll">
            {activeSideTab === 'queue' && currentListId ? renderQueueList() : renderMemoryContent()}
          </div>
        </aside>
      </div>
    )
  }

  return (
    <div className={`yt ${audioOnly ? 'audio-mode' : ''}`}>
      {/* Barra superior limpa (estilo Lofi.co) */}
      <div className="yt-topbar">
        <div className="yt-now-info">
          <span className="yt-now-badge" title={currentCat.label}>
            {currentTrack ? currentCat.icon : '▶'}
          </span>
          <span
            className="yt-now-title"
            title={currentQueueItem?.title || currentTrack?.title || state.youtubeUrl || 'Nenhuma música tocando'}
          >
            {currentQueueItem?.title || currentTrack?.title || (embed ? 'Reproduzindo vídeo' : 'Escolha ou adicione uma música')}
          </span>
          <TopicTag topic={currentTopic} />
        </div>

        <div className="row tight" style={{ flexShrink: 0 }}>
          <button
            type="button"
            className={`chip yt-bar-btn ${showAdd ? 'active' : ''}`}
            onClick={() => {
              setShowAdd((s) => !s)
              if (!showAdd) {
                setShowMemory(false)
                setShowQueue(false)
              }
            }}
            title="Adicionar novo vídeo ou playlist do YouTube"
          >
            <IconPlus size={14} />
          </button>
          {currentListId && (
            <button
              type="button"
              className={`chip yt-bar-btn ${showQueue ? 'active' : ''}`}
              onClick={() => {
                setShowQueue((s) => !s)
                if (!showQueue) {
                  setShowMemory(false)
                  setShowAdd(false)
                }
              }}
              title="Ver fila da playlist e o que vem a seguir"
            >
              <IconList size={14} />
              <span>{queueLoading ? '…' : queue.length || 'Fila'}</span>
            </button>
          )}
          <button
            type="button"
            className={`chip yt-bar-btn ${audioOnly ? 'active' : ''}`}
            onClick={() => setConfig({ audioOnly: !audioOnly })}
            title={audioOnly ? 'Mostrar vídeo completo' : 'Modo compacto / só áudio (mantém tocando)'}
          >
            {audioOnly ? <IconVideo size={14} /> : <IconHeadphones size={14} />}
          </button>
          {!audioOnly && (
            <button
              type="button"
              className="chip yt-bar-btn"
              onClick={() => setConfig({ sidePanel: true })}
              title="Colocar fila/memória na lateral do vídeo (estilo YouTube)"
            >
              {sidePanelIcon}
            </button>
          )}
          <button
            type="button"
            className={`chip yt-bar-btn ${showMemory ? 'active' : ''}`}
            onClick={() => {
              setShowMemory((s) => !s)
              if (!showMemory) {
                setShowAdd(false)
                setShowQueue(false)
              }
            }}
            title="Abrir memória de músicas, categorias e música padrão"
          >
            <IconMusic size={13} />
            <span>{library.length}</span>
          </button>
        </div>
      </div>

      {/* Faixa "A seguir" quando há playlist ativa e a fila está fechada */}
      {nextQueueItem && !showQueue && !showMemory && !showAdd && (
        <div className="yt-upnext-bar">
          <span className="yt-upnext-tag">A seguir</span>
          <button
            type="button"
            className="yt-upnext-btn"
            onClick={() => playFromQueue(nextQueueItem)}
            title={`Pular para: ${nextQueueItem.title}`}
          >
            <span className="yt-title">{nextQueueItem.title}</span>
            {nextQueueItem.duration && <small className="muted yt-q-dur">{nextQueueItem.duration}</small>}
          </button>
          <button
            type="button"
            className="yt-mini-icon"
            title="Ver toda a fila da playlist"
            onClick={() => setShowQueue(true)}
          >
            <IconList size={13} />
          </button>
        </div>
      )}

      {/* Painel da Fila da Playlist */}
      {showQueue && currentListId && (
        <div className="yt-memory yt-queue">
          <div className="row between yt-drawer-head">
            <strong className="small row tight">
              <IconList size={14} />
              <span>
                Fila da playlist ({queue.length} {queue.length === 1 ? 'vídeo' : 'vídeos'})
              </span>
            </strong>
            <button type="button" className="yt-mini-icon" onClick={() => setShowQueue(false)} title="Fechar fila">
              <IconClose size={14} />
            </button>
          </div>
          {queueLoading ? (
            <p className="muted small" style={{ margin: '6px 0' }}>
              Carregando faixas da playlist…
            </p>
          ) : queue.length === 0 ? (
            <p className="muted small" style={{ margin: '6px 0' }}>
              Não foi possível listar esta playlist (ela pode ser privada ou mix dinâmico).
            </p>
          ) : (
            <ul className="plain yt-queue-list">
              {queue.map((item, idx) => {
                const isCurrent = idx === queueIndex
                const isNext = nextQueueItem?.id === item.id
                return (
                  <li key={item.id} className={isCurrent ? 'active' : ''}>
                    <button
                      type="button"
                      className="yt-queue-btn"
                      onClick={() => playFromQueue(item)}
                      title={`${item.title}${item.channel ? ` — ${item.channel}` : ''}`}
                    >
                      <span className={`yt-q-idx ${isCurrent ? 'playing' : ''}`}>
                        {isCurrent ? <IconVolumeHigh size={13} /> : String(idx + 1).padStart(2, '0')}
                      </span>
                      <img
                        src={`https://i.ytimg.com/vi/${item.id}/default.jpg`}
                        alt=""
                        className="yt-q-thumb"
                        loading="lazy"
                      />
                      <span className="yt-q-meta">
                        <span className="yt-title">{item.title}</span>
                        {item.channel && <small className="muted yt-title">{item.channel}</small>}
                      </span>
                      {isNext && <span className="yt-next-badge">A seguir</span>}
                      {item.duration && <small className="muted yt-q-dur">{item.duration}</small>}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}

      {/* Sugestão de 1 clique quando há playlist vinculada ao Tópico filtrado */}
      {topicTrackSuggestion && activeFilterTopic && (
        <div className="yt-topic-suggest">
          <span className="dot" style={{ background: activeFilterTopic.color }} />
          <span className="yt-suggest-text">
            Playlist de <strong>{activeFilterTopic.name}</strong>: {topicTrackSuggestion.title}
          </span>
          <button
            type="button"
            className="chip active"
            style={{ padding: '2px 8px', fontSize: 11 }}
            onClick={() => void playTrack(topicTrackSuggestion.url, { title: topicTrackSuggestion.title })}
          >
            ▶ Tocar
          </button>
        </div>
      )}

      {/* Formulário recolhível para adicionar novo link (`＋`) */}
      {showAdd && (
        <form className="yt-add-panel" onSubmit={handleAddSubmit}>
          <div className="row tight">
            <input
              autoFocus
              placeholder="Cole o link do vídeo ou playlist do YouTube…"
              value={draftUrl}
              onChange={(e) => setDraftUrl(e.target.value)}
            />
            <button type="submit" className="primary" disabled={!draftUrl.trim()}>
              Tocar
            </button>
          </div>
          <div className="row tight">
            <input
              placeholder="Nome / apelido (opcional — busca automático)"
              value={draftTitle}
              onChange={(e) => setDraftTitle(e.target.value)}
              style={{ flex: 1, minWidth: 110 }}
            />
            <select
              value={draftCat}
              onChange={(e) => setDraftCat(e.target.value as TrackCategory)}
              title="Categoria / humor"
            >
              {TRACK_CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.icon} {c.label}
                </option>
              ))}
            </select>
            <TopicSelect value={addTopicId} onChange={setDraftTopic} />
          </div>
        </form>
      )}

      {/* Faixa rápida de categorias + chips (quando a memória está fechada) */}
      {!showMemory && !showAdd && library.length > 0 && (
        <div className="yt-quick-strip">
          <div className="yt-chips">
            {filteredTracks.slice(0, 8).map((t) => {
              const c = categoryInfo(t.category)
              return (
                <button
                  key={t.url}
                  type="button"
                  className={`chip yt-chip ${t.url === state.youtubeUrl ? 'active' : ''}`}
                  onClick={() => void playTrack(t.url, { title: t.title })}
                  title={`${t.title} (${c.label})`}
                >
                  <span>{t.isDefault ? '★' : t.favorite ? '📌' : c.icon}</span>
                  <span className="yt-chip-label">{t.title}</span>
                </button>
              )
            })}
            {filteredTracks.length === 0 && filter && (
              <button
                type="button"
                className="chip small"
                onClick={() => setIgnoreTopicFilter(true)}
              >
                Nenhuma música neste tópico · Ver todas ({library.length})
              </button>
            )}
          </div>
        </div>
      )}

      {/* Painel de Memória com Pastas/Categorias de Humor e edição de Tópico */}
      {showMemory && (
        <div ref={memoryScrollRef} className="yt-memory">
          <div className="row between" style={{ flexWrap: 'wrap', gap: 6 }}>
            <div className="row tight" style={{ flexWrap: 'wrap' }}>
              <button
                type="button"
                className={`chip yt-cat-pill ${catFilter === 'all' ? 'active' : ''}`}
                onClick={() => setCatFilter('all')}
              >
                Todas ({library.length})
              </button>
              {TRACK_CATEGORIES.map((c) => {
                const count = library.filter((t) => (t.category ?? 'other') === c.id).length
                return (
                  <button
                    key={c.id}
                    type="button"
                    className={`chip yt-cat-pill ${catFilter === c.id ? 'active' : ''}`}
                    onClick={() => setCatFilter(c.id)}
                  >
                    {c.icon} {c.label}
                    {count > 0 ? ` (${count})` : ''}
                  </button>
                )
              })}
            </div>
            {filter && (
              <button
                type="button"
                className={`chip yt-cat-pill ${!ignoreTopicFilter ? 'active' : ''}`}
                onClick={() => setIgnoreTopicFilter((v) => !v)}
                title="Alternar entre só o tópico filtrado ou todas as músicas"
              >
                {ignoreTopicFilter ? 'Mostrando todas' : 'Só do tópico'}
              </button>
            )}
          </div>

          {filteredTracks.length === 0 ? (
            <p className="muted small" style={{ margin: '6px 0' }}>
              Nenhuma música nesta categoria. Clique em <strong>＋</strong> para adicionar uma.
            </p>
          ) : (
            <ul className="plain yt-memory-list">
              {filteredTracks.map((t) => {
                const c = categoryInfo(t.category)
                const topic = t.topicId ? byId.get(t.topicId) : undefined
                return (
                  <li key={t.url} className={t.url === state.youtubeUrl ? 'active' : ''}>
                    {editingUrl === t.url ? (
                      <TrackInlineEdit
                        track={t}
                        onSave={(patch) => {
                          void updateTrackMeta(t.url, patch)
                          setEditingUrl(null)
                        }}
                        onCancel={() => setEditingUrl(null)}
                      />
                    ) : (
                      <>
                        <button
                          type="button"
                          className="yt-play-btn"
                          onClick={() => void playTrack(t.url, { title: t.title })}
                          title="Clique para tocar"
                        >
                          <span className="yt-icon">{t.url === state.youtubeUrl ? '🔊' : c.icon}</span>
                          <span className="yt-title">{t.title}</span>
                        </button>
                        <TopicTag topic={topic} />
                        <span className="row tight">
                          <button
                            type="button"
                            className={`icon-btn ghost ${t.isDefault ? 'on' : ''}`}
                            title={t.isDefault ? 'Música padrão (abre ao iniciar)' : 'Definir como música padrão'}
                            onClick={() => void setDefaultTrack(t.url)}
                          >
                            {t.isDefault ? '★' : '☆'}
                          </button>
                          <button
                            type="button"
                            className={`icon-btn ghost ${t.favorite ? 'on' : ''}`}
                            title={t.favorite ? 'Remover dos favoritos' : 'Fixar nos favoritos'}
                            onClick={() => void toggleFavoriteTrack(t.url)}
                          >
                            📌
                          </button>
                          <button
                            type="button"
                            className="icon-btn ghost"
                            title="Editar nome, categoria e tópico"
                            onClick={() => setEditingUrl(t.url)}
                          >
                            ✎
                          </button>
                          <button
                            type="button"
                            className="icon-btn ghost"
                            title="Remover da memória"
                            onClick={() => {
                              void removeTrack(t.url)
                              if (state.youtubeUrl === t.url) update({ youtubeUrl: '' })
                            }}
                          >
                            ✕
                          </button>
                        </span>
                      </>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}

      {/* Player customizado (vídeo com hover instantâneo + mini-player completo no modo só áudio) */}
      {embed ? (
        <YouTubePlayer
          url={state.youtubeUrl}
          audioOnly={audioOnly}
          autoplay={userInitiated}
          trackTitle={currentQueueItem?.title || currentTrack?.title}
          categoryIcon={currentCat.icon}
          categoryLabel={currentCat.label}
          topic={currentTopic}
          thumb={thumb}
          onExitAudioOnly={() => setConfig({ audioOnly: false })}
          onPrev={() => stepTrack(-1)}
          onNext={() => stepTrack(1)}
          onVideoChange={(vid) => setLiveVideoId(vid)}
          handleRef={playerHandleRef}
        />
      ) : (
        <div className="yt-empty muted">
          <div className="stack" style={{ alignItems: 'center', gap: 8 }}>
            <span>
              {state.youtubeUrl ? 'Link do YouTube inválido.' : 'Nenhuma música selecionada.'}
            </span>
            <button type="button" className="primary" onClick={() => setShowAdd(true)}>
              ＋ Adicionar música ou playlist
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

function TrackInlineEdit({
  track,
  onSave,
  onCancel,
}: {
  track: SavedTrack
  onSave: (patch: { title: string; category: TrackCategory; topicId: string }) => void
  onCancel: () => void
}) {
  const [title, setTitle] = useState(track.title)
  const [category, setCategory] = useState<TrackCategory>(track.category ?? 'other')
  const [topicId, setTopicId] = useState(track.topicId ?? '')

  return (
    <form
      className="row tight"
      style={{ flex: 1, minWidth: 0 }}
      onSubmit={(e) => {
        e.preventDefault()
        onSave({ title, category, topicId })
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onCancel()
      }}
    >
      <input
        autoFocus
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        style={{ flex: 1, minWidth: 90 }}
      />
      <select value={category} onChange={(e) => setCategory(e.target.value as TrackCategory)}>
        {TRACK_CATEGORIES.map((c) => (
          <option key={c.id} value={c.id}>
            {c.icon} {c.label}
          </option>
        ))}
      </select>
      <TopicSelect value={topicId} onChange={setTopicId} />
      <button type="submit" className="icon-btn" title="Salvar">
        ✓
      </button>
      <button type="button" className="icon-btn ghost" title="Cancelar" onClick={onCancel}>
        ✕
      </button>
    </form>
  )
}
