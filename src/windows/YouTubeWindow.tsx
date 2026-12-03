import { useState } from 'react'
import { useFocus } from '../focus/FocusContext'
import {
  fetchYouTubeTitle,
  loadYouTubeLibrary,
  rememberYouTubeTrack,
  removeTrack,
  renameTrack,
  setDefaultTrack,
  toggleFavoriteTrack,
  toYouTubeEmbed,
  type SavedTrack,
} from '../lib/youtube'

/**
 * Player do YouTube integrado ao Foco, com memória de músicas/playlists:
 * guarda o que você tocar, busca o nome do vídeo automaticamente, permite
 * favoritar (📌), renomear (clique duplo), definir como padrão (★) e excluir (✕).
 */
export default function YouTubeWindow() {
  const { state, update } = useFocus()
  const [draft, setDraft] = useState(state.youtubeUrl)
  const [lastSyncedUrl, setLastSyncedUrl] = useState(state.youtubeUrl)
  if (state.youtubeUrl !== lastSyncedUrl) {
    setLastSyncedUrl(state.youtubeUrl)
    setDraft(state.youtubeUrl)
  }
  const [customTitle, setCustomTitle] = useState('')
  const [library, setLibrary] = useState<SavedTrack[]>(loadYouTubeLibrary)
  const [showMemory, setShowMemory] = useState(false)
  const embed = toYouTubeEmbed(state.youtubeUrl)

  async function openUrl(urlToOpen: string, nameHint?: string) {
    const clean = urlToOpen.trim()
    if (!clean) return
    update({ youtubeUrl: clean })
    setDraft(clean)
    if (toYouTubeEmbed(clean)) {
      const next = rememberYouTubeTrack(clean, nameHint)
      setLibrary(next)
      setCustomTitle('')
      if (!nameHint) {
        const fetched = await fetchYouTubeTitle(clean)
        setLibrary(rememberYouTubeTrack(clean, fetched))
      }
    }
  }

  function handleRename(track: SavedTrack) {
    const next = prompt('Nome para esta música/vídeo:', track.title)
    if (next?.trim()) setLibrary(renameTrack(track.url, next.trim()))
  }

  const currentTrack = library.find((t) => t.url === state.youtubeUrl)

  return (
    <div className="yt">
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault()
          void openUrl(draft, customTitle)
        }}
      >
        <input
          placeholder="Cole o link do vídeo ou playlist do YouTube"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
        <input
          placeholder="Nome (opcional)"
          value={customTitle}
          onChange={(e) => setCustomTitle(e.target.value)}
          style={{ maxWidth: 140 }}
          title="Dê um apelido para lembrar (ou deixe em branco para buscar o título automático)"
        />
        <button type="submit" className="primary">
          Tocar
        </button>
        <button
          type="button"
          className={`chip ${showMemory ? 'active' : ''}`}
          onClick={() => setShowMemory((s) => !s)}
          title="Ver memória de músicas e definir música padrão"
        >
          🎵 Memória ({library.length})
        </button>
      </form>

      {library.length > 0 && !showMemory && (
        <div className="yt-chips">
          {library.slice(0, 6).map((t) => (
            <button
              key={t.url}
              type="button"
              className={`chip yt-chip ${t.url === state.youtubeUrl ? 'active' : ''}`}
              onClick={() => void openUrl(t.url, t.title)}
              onDoubleClick={() => handleRename(t)}
              title={`${t.title}\nClique: tocar · Clique duplo: renomear`}
            >
              {t.isDefault ? '★ ' : t.favorite ? '📌 ' : '▶ '}
              <span>{t.title}</span>
            </button>
          ))}
        </div>
      )}

      {showMemory && (
        <div className="yt-memory">
          <div className="row between">
            <small className="muted">
              ★ = abre por padrão · 📌 = fixa no topo · Clique duplo no nome para renomear
            </small>
            {currentTrack && !currentTrack.isDefault && (
              <button
                type="button"
                className="chip"
                onClick={() => setLibrary(setDefaultTrack(currentTrack.url))}
              >
                ★ Tornar atual padrão
              </button>
            )}
          </div>
          {library.length === 0 ? (
            <p className="muted small">Nenhuma música salva ainda. Cole um link do YouTube acima e clique em Tocar.</p>
          ) : (
            <ul className="plain yt-memory-list">
              {library.map((t) => (
                <li key={t.url} className={t.url === state.youtubeUrl ? 'active' : ''}>
                  <button
                    type="button"
                    className="yt-play-btn"
                    onClick={() => void openUrl(t.url, t.title)}
                    onDoubleClick={() => handleRename(t)}
                    title="Clique para tocar · Clique duplo para renomear"
                  >
                    <span className="yt-icon">{t.url === state.youtubeUrl ? '🔊' : '▶'}</span>
                    <span className="yt-title">{t.title}</span>
                  </button>
                  <span className="row tight">
                    <button
                      type="button"
                      className={`icon-btn ghost ${t.isDefault ? 'on' : ''}`}
                      title={t.isDefault ? 'Música padrão (abre sozinha ao iniciar)' : 'Definir como música padrão'}
                      onClick={() => setLibrary(setDefaultTrack(t.url))}
                    >
                      {t.isDefault ? '★' : '☆'}
                    </button>
                    <button
                      type="button"
                      className={`icon-btn ghost ${t.favorite ? 'on' : ''}`}
                      title={t.favorite ? 'Remover dos favoritos' : 'Fixar nos favoritos'}
                      onClick={() => setLibrary(toggleFavoriteTrack(t.url))}
                    >
                      📌
                    </button>
                    <button
                      type="button"
                      className="icon-btn ghost"
                      title="Renomear"
                      onClick={() => handleRename(t)}
                    >
                      ✎
                    </button>
                    <button
                      type="button"
                      className="icon-btn ghost"
                      title="Remover da memória"
                      onClick={() => {
                        setLibrary(removeTrack(t.url))
                        if (state.youtubeUrl === t.url) {
                          update({ youtubeUrl: '' })
                          setDraft('')
                        }
                      }}
                    >
                      ✕
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {embed ? (
        <iframe
          className="yt-frame"
          src={embed}
          title="YouTube"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          referrerPolicy="strict-origin-when-cross-origin"
          allowFullScreen
        />
      ) : (
        <div className="yt-empty muted">
          {state.youtubeUrl ? 'Link do YouTube inválido.' : 'Nenhum vídeo selecionado. Escolha um da memória ou cole um link acima.'}
        </div>
      )}
    </div>
  )
}
