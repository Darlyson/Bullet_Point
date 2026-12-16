import { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  deleteTrashItemPermanently,
  emptyTrash,
  restoreTrashItem,
  useTrash,
  type TrackedTable,
} from '../lib/history'
import { IconClose } from '../windows/YouTubeIcons'

function formatDeletedAt(ts: number): string {
  const diffMin = Math.floor((Date.now() - ts) / 60_000)
  if (diffMin < 1) return 'agora'
  if (diffMin < 60) return `há ${diffMin} min`
  const diffH = Math.floor(diffMin / 60)
  if (diffH < 24) return `há ${diffH}h`
  const diffD = Math.floor(diffH / 24)
  return `há ${diffD} dia${diffD > 1 ? 's' : ''}`
}

export default function TrashDialog({ onClose }: { onClose: () => void }) {
  const items = useTrash()
  const [filter, setFilter] = useState<'all' | TrackedTable>('all')
  const [query, setQuery] = useState('')
  const [confirmEmpty, setConfirmEmpty] = useState(false)

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return items.filter((item) => {
      if (filter !== 'all' && item.table !== filter) return false
      if (!q) return true
      return (
        item.title.toLowerCase().includes(q) ||
        (item.subtitle?.toLowerCase().includes(q) ?? false)
      )
    })
  }, [items, filter, query])

  return createPortal(
    <div
      className="cal-modal-backdrop"
      style={{ zIndex: 9996 }}
      onClick={onClose}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose()
      }}
    >
      <div className="trash-modal" onClick={(e) => e.stopPropagation()}>
        <div className="row between">
          <div className="row tight">
            <strong style={{ fontSize: 15 }}>🗑 Lixeira</strong>
            <span className="small muted">({items.length})</span>
          </div>
          <button type="button" className="yt-mini-icon" onClick={onClose} title="Fechar (Esc)">
            <IconClose size={14} />
          </button>
        </div>

        <p className="small muted" style={{ margin: 0 }}>
          Itens excluídos ficam guardados por até 30 dias. Clique em <strong>Restaurar</strong> para devolvê-los ao lugar original (ou use <kbd>Ctrl+Z</kbd> logo após excluir).
        </p>

        <div className="row between" style={{ gap: 8, flexWrap: 'wrap' }}>
          <div className="focus-tabs" role="tablist">
            {(
              [
                { id: 'all', label: 'Tudo' },
                { id: 'bullets', label: 'Tarefas & Eventos' },
                { id: 'notes', label: 'Notas' },
                { id: 'habits', label: 'Hábitos' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={filter === t.id}
                className={`focus-tab ${filter === t.id ? 'active' : ''}`}
                onClick={() => setFilter(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>
          <input
            style={{ flex: 1, minWidth: 140, fontSize: 12, padding: '4px 8px' }}
            placeholder="Filtrar na lixeira…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        <div className="trash-list">
          {filtered.length === 0 ? (
            <div className="trash-empty muted small">
              {items.length === 0 ? 'A lixeira está vazia.' : 'Nenhum item encontrado para este filtro.'}
            </div>
          ) : (
            filtered.map((item) => (
              <div key={item.trashId} className="trash-row">
                <span className="trash-ic" aria-hidden="true">
                  {item.table === 'notes' ? '✎' : item.table === 'habits' ? '✔' : '•'}
                </span>
                <div className="trash-meta">
                  <div className="trash-title">{item.title}</div>
                  <div className="small muted">
                    {item.subtitle ? `${item.subtitle} · ` : ''}
                    excluído {formatDeletedAt(item.deletedAt)}
                  </div>
                </div>
                <div className="row tight" style={{ flexShrink: 0 }}>
                  <button
                    type="button"
                    className="chip active"
                    title="Restaurar este item"
                    onClick={() => void restoreTrashItem(item.trashId)}
                  >
                    ↩ Restaurar
                  </button>
                  <button
                    type="button"
                    className="icon-btn ghost"
                    title="Excluir permanentemente"
                    onClick={() => deleteTrashItemPermanently(item.trashId)}
                  >
                    ✕
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        <div className="row between" style={{ marginTop: 2 }}>
          {items.length > 0 ? (
            confirmEmpty ? (
              <div className="row tight">
                <span className="small" style={{ color: 'var(--err)' }}>
                  Apagar tudo permanentemente?
                </span>
                <button
                  type="button"
                  className="chip"
                  style={{ background: 'var(--err)', color: '#fff', borderColor: 'transparent' }}
                  onClick={() => {
                    emptyTrash()
                    setConfirmEmpty(false)
                  }}
                >
                  Sim, esvaziar
                </button>
                <button type="button" className="chip" onClick={() => setConfirmEmpty(false)}>
                  Cancelar
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="ghost small"
                style={{ color: 'var(--err)' }}
                onClick={() => setConfirmEmpty(true)}
              >
                🗑 Esvaziar lixeira
              </button>
            )
          ) : (
            <span />
          )}
          <button type="button" className="primary" onClick={onClose}>
            Fechar
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
