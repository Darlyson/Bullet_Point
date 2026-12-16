import { useEffect, useRef, useState } from 'react'
import { db, type WindowKind, type Workspace } from '../db/db'
import {
  addWindow,
  applyWorkspacePreset,
  createWorkspace,
  createWorkspaceFromPreset,
  GRID_COLS,
  GRID_ROWS,
  organizeWorkspace,
  resetWorkspaceToDefault,
  WORKSPACE_PRESETS,
} from '../lib/workspaces'
import { WINDOW_TYPES } from '../windows/registry'
import { useFocus } from '../focus/FocusContext'
import { formatDuration } from '../lib/date'
import { exportData, importData } from '../lib/backup'
import WindowControls from './WindowControls'
import ShortcutList from '../desktop/ShortcutList'
import { checkForUpdates, installPendingUpdate, useUpdater } from '../desktop/updater'
import { isDesktop } from '../lib/desktop'
import GoogleDialog, { GoogleLogo } from '../google/GoogleDialog'
import { since, useGoogleStatus } from '../google/store'
import { useCloudStatus } from '../cloud/store'
import { TopicSelect, useTopics } from '../components/topics'
import CommandPalette from '../components/CommandPalette'
import TrashDialog from '../components/TrashDialog'
import { redo, undo, useHistoryState, useTrash } from '../lib/history'
import { useTopicFilter } from '../topics/context'

interface Props {
  workspaces: Workspace[]
  active: Workspace
  onSelect: (id: string) => void
}

export default function TopBar({ workspaces, active, onSelect }: Props) {
  const [menu, setMenu] = useState<'add' | 'presets' | 'data' | null>(null)
  const [googleOpen, setGoogleOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [trashOpen, setTrashOpen] = useState(false)
  const trashItems = useTrash()
  const history = useHistoryState()
  const google = useGoogleStatus()
  const cloud = useCloudStatus()
  const updater = useUpdater()
  const desktop = isDesktop()
  const fileRef = useRef<HTMLInputElement>(null)
  const { state, elapsed, remaining } = useFocus()
  const filter = useTopicFilter()
  const filterTopic = useTopics().byId.get(filter.topicId)

  const hasWindow = (k: WindowKind) => active.windows.some((w) => w.kind === k)
  const syncConnected = google.connected || cloud.connected
  const syncBusy = google.syncing || cloud.syncing
  const lastSync = Math.max(google.lastSync ?? 0, cloud.lastSync ?? 0) || undefined

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPaletteOpen((v) => !v)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const syncError = google.error || cloud.error

  async function newWorkspace() {
    const name = prompt('Nome do novo espaço de trabalho:', 'Novo espaço')
    if (name?.trim()) onSelect(await createWorkspace(name.trim()))
  }

  async function rename(ws: Workspace) {
    const name = prompt('Renomear espaço:', ws.name)
    if (name?.trim()) await db.workspaces.update(ws.id, { name: name.trim() })
  }

  async function removeWs(ws: Workspace) {
    if (workspaces.length <= 1) return alert('Precisa existir pelo menos um espaço.')
    if (!confirm(`Excluir o espaço "${ws.name}"? (Seus dados não são apagados, só o layout.)`)) return
    await db.workspaces.delete(ws.id)
    onSelect(workspaces.find((w) => w.id !== ws.id)!.id)
  }

  async function doExport() {
    const blob = await exportData()
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `bullet-point-backup-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(a.href)
    setMenu(null)
  }

  async function doImport(file: File) {
    if (!confirm('Importar vai SUBSTITUIR todos os dados atuais. Continuar?')) return
    try {
      await importData(file)
      location.reload()
    } catch (e) {
      alert((e as Error).message)
    }
  }

  // Áreas com data-tauri-drag-region arrastam o app (clique duplo maximiza).
  return (
    <>
      <nav className="topbar" data-tauri-drag-region onMouseLeave={() => setMenu(null)}>
        <div className="brand" data-tauri-drag-region>◆ Bullet Point</div>
        {import.meta.env.DEV && (
          <span className="dev-badge" data-tauri-drag-region title="Versão de teste (npm run desktop / npm run dev). Os dados são separados do app instalado.">
            TESTE
          </span>
        )}

        <div className="tabs">
          {workspaces.map((ws) => (
            <button
              key={ws.id}
              className={`tab ${ws.id === active.id ? 'active' : ''}`}
              onClick={() => onSelect(ws.id)}
              onDoubleClick={() => rename(ws)}
              onContextMenu={(e) => {
                e.preventDefault()
                void removeWs(ws)
              }}
              title="Clique duplo: renomear · Botão direito: excluir"
            >
              {ws.name}
            </button>
          ))}
          <button className="tab ghost" onClick={newWorkspace} title="Novo espaço de trabalho">
            +
          </button>
        </div>

        <div className="spacer" data-tauri-drag-region />

        <div
          className={`topic-filter ${filterTopic ? 'on' : ''}`}
          style={filterTopic ? { borderColor: filterTopic.color } : undefined}
        >
          {filterTopic && <span className="dot" style={{ background: filterTopic.color }} />}
          <TopicSelect allowAll value={filter.topicId} onChange={filter.setTopicId} title="Filtrar todas as janelas por tópico" />
          {filterTopic && (
            <button className="icon-btn ghost" title="Tirar o filtro" onClick={() => filter.setTopicId('')}>
              ✕
            </button>
          )}
        </div>

        {syncError && (
          <button className="chip warn" onClick={() => setGoogleOpen(true)} title={syncError}>
            ⚠ Conta Google
          </button>
        )}

        {state.status !== 'idle' && (
          <div className={`mini-timer ${state.status}`} title={state.label}>
            ⏱ {formatDuration(remaining ?? elapsed)}
          </div>
        )}

        <button
          className="chip"
          onClick={() => setPaletteOpen(true)}
          title="Busca global em Notas, Tarefas, Eventos, Hábitos e Tópicos (Ctrl+K)"
        >
          🔍 <span className="muted" style={{ fontSize: 10, marginLeft: 2 }}>Ctrl+K</span>
        </button>

        <div className="menu-wrap">
          <button className="primary" onClick={() => setMenu(menu === 'add' ? null : 'add')}>
            + Janela
          </button>
          {menu === 'add' && (
            <div className="menu">
              {(Object.keys(WINDOW_TYPES) as WindowKind[]).map((k) => {
                const t = WINDOW_TYPES[k]
                const disabled = t.single && hasWindow(k)
                return (
                  <button
                    key={k}
                    disabled={disabled}
                    onClick={() => {
                      void addWindow(active, k)
                      setMenu(null)
                    }}
                  >
                    <span className="win-icon">{t.icon}</span>
                    <span>
                      <strong>{t.title}</strong>
                      <small>{disabled ? 'já está aberta' : t.description}</small>
                    </span>
                  </button>
                )
              })}
            </div>
          )}
        </div>

        <div className="menu-wrap">
          <button
            className={menu === 'presets' ? 'chip active' : 'chip'}
            onClick={() => setMenu(menu === 'presets' ? null : 'presets')}
            title="Modelos prontos de layout (estilo Unity / Photoshop)"
          >
            ⊞ Modelos
          </button>
          {menu === 'presets' && (
            <div className="menu preset-menu">
              <div className="preset-menu-head">
                <strong className="small">Modelos de tela</strong>
                <span className="small muted">Clique para aplicar ou + para nova aba</span>
              </div>
              {WORKSPACE_PRESETS.map((preset) => (
                <div key={preset.id} className="preset-row">
                  <button
                    type="button"
                    className="preset-apply"
                    onClick={() => {
                      void applyWorkspacePreset(active, preset)
                      setMenu(null)
                    }}
                    title={`Aplicar "${preset.name}" na aba atual`}
                  >
                    <svg
                      className="preset-wireframe"
                      viewBox={`0 0 ${GRID_COLS} ${GRID_ROWS}`}
                      aria-hidden="true"
                    >
                      {preset.slots.map((s, idx) => (
                        <rect
                          key={idx}
                          x={s.x + 0.5}
                          y={s.y + 0.5}
                          width={Math.max(1, s.w - 1)}
                          height={Math.max(1, s.h - 1)}
                          rx={1.1}
                        />
                      ))}
                    </svg>
                    <span className="preset-meta">
                      <strong>
                        {preset.icon} {preset.name}
                      </strong>
                      <small>{preset.description}</small>
                    </span>
                  </button>
                  <button
                    type="button"
                    className="preset-newtab"
                    title={`Abrir "${preset.name}" em uma nova aba`}
                    onClick={async () => {
                      const id = await createWorkspaceFromPreset(preset)
                      onSelect(id)
                      setMenu(null)
                    }}
                  >
                    +
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <button
          className="chip"
          onClick={() => organizeWorkspace(active)}
          title="Junta as janelas no topo, sem buracos nem sobreposições"
          disabled={active.locked}
        >
          ▦ Organizar
        </button>
        <button
          className={active.snap === 'auto' ? 'chip active' : 'chip'}
          onClick={() => db.workspaces.update(active.id, { snap: active.snap === 'auto' ? 'free' : 'auto' })}
          title="Livre: a janela fica onde você soltar. Auto: as janelas sobem e se empilham sozinhas."
        >
          {active.snap === 'auto' ? '⇧ Auto-encaixe' : '✥ Livre'}
        </button>
        <button
          className={active.locked ? 'chip active' : 'chip'}
          onClick={() => db.workspaces.update(active.id, { locked: !active.locked })}
          title="Travar o layout para não mover janelas sem querer"
        >
          {active.locked ? '🔒 Travado' : '🔓 Editar'}
        </button>

        {desktop && (updater.status === 'available' || updater.status === 'downloading' || updater.status === 'installing') && (
          <button
            className="chip active"
            disabled={updater.status !== 'available'}
            onClick={() => void installPendingUpdate()}
            title={updater.notes ? `Novidades:\n${updater.notes}` : `Baixar e instalar v${updater.version}`}
          >
            {updater.status === 'available'
              ? `⬇ Atualizar v${updater.version}`
              : updater.status === 'installing'
                ? 'Reiniciando…'
                : updater.progress !== undefined
                  ? `Baixando ${updater.progress}%…`
                  : 'Baixando…'}
          </button>
        )}

        <button
          className={`chip google-chip ${syncConnected ? 'connected' : ''}`}
          onClick={() => setGoogleOpen(true)}
          title={
            syncConnected
              ? `Conectado como ${google.account || cloud.email || 'Conta Google'}`
              : 'Entrar com o Google'
          }
        >
          <GoogleLogo size={14} />
          <span>{syncConnected ? (google.account || cloud.email || 'Conectado').split('@')[0] : 'Entrar'}</span>
        </button>

        <div className="menu-wrap">
          <button className="ghost" onClick={() => setMenu(menu === 'data' ? null : 'data')} title="Backup, sincronização e atalhos">
            ⋯
          </button>
          {menu === 'data' && (
            <div className="menu right">
              <button
                onClick={() => {
                  setGoogleOpen(true)
                  setMenu(null)
                }}
              >
                <span className="win-icon">☁</span>
                <span>
                  <strong>Conta Google (Agenda + Nuvem)</strong>
                  <small>
                    {syncConnected
                      ? `${syncBusy ? 'Sincronizando…' : `Sincronizado ${since(lastSync)}`}`
                      : 'Entrar com 1 clique para sincronizar tudo'}
                  </small>
                </span>
              </button>
              <button
                disabled={!history.canUndo}
                onClick={() => {
                  setMenu(null)
                  void undo()
                }}
              >
                <span className="win-icon">↩</span>
                <span>
                  <strong>Desfazer (Ctrl+Z)</strong>
                  <small>{history.canUndo ? history.undoLabel : 'Nada para desfazer'}</small>
                </span>
              </button>
              <button
                disabled={!history.canRedo}
                onClick={() => {
                  setMenu(null)
                  void redo()
                }}
              >
                <span className="win-icon">↪</span>
                <span>
                  <strong>Refazer (Ctrl+Y)</strong>
                  <small>{history.canRedo ? history.redoLabel : 'Nada para refazer'}</small>
                </span>
              </button>
              <button
                onClick={() => {
                  setTrashOpen(true)
                  setMenu(null)
                }}
              >
                <span className="win-icon">🗑</span>
                <span>
                  <strong>
                    Lixeira {trashItems.length > 0 ? `(${trashItems.length})` : ''}
                  </strong>
                  <small>
                    {trashItems.length > 0
                      ? `${trashItems.length} item(ns) para recuperar`
                      : 'Recuperar tarefas, eventos, notas e hábitos'}
                  </small>
                </span>
              </button>
              <button onClick={doExport}>
                <span className="win-icon">⤓</span>
                <span>
                  <strong>Exportar backup</strong>
                  <small>Salva tudo num arquivo .json</small>
                </span>
              </button>
              <button onClick={() => fileRef.current?.click()}>
                <span className="win-icon">⤒</span>
                <span>
                  <strong>Importar backup</strong>
                  <small>Substitui os dados atuais</small>
                </span>
              </button>
              <button
                disabled={active.locked}
                onClick={() => {
                  setMenu(null)
                  if (confirm(`Restaurar as janelas e posições padrão do espaço "${active.name}"?`)) {
                    void resetWorkspaceToDefault(active)
                  }
                }}
              >
                <span className="win-icon">↺</span>
                <span>
                  <strong>Restaurar layout padrão</strong>
                  <small>Volta as janelas da aba "{active.name}" ao padrão</small>
                </span>
              </button>
              {desktop && (
                <button
                  disabled={updater.status === 'checking' || updater.status === 'downloading' || updater.status === 'installing'}
                  onClick={() => {
                    if (updater.status === 'available') {
                      setMenu(null)
                      void installPendingUpdate()
                    } else {
                      void checkForUpdates()
                    }
                  }}
                >
                  <span className="win-icon">⬇</span>
                  <span>
                    <strong>
                      {updater.status === 'available'
                        ? `Instalar atualização v${updater.version}`
                        : 'Verificar atualizações'}
                    </strong>
                    <small>
                      {updater.status === 'checking'
                        ? 'Verificando no GitHub…'
                        : updater.status === 'downloading'
                          ? `Baixando${updater.progress !== undefined ? ` (${updater.progress}%)` : '…'}`
                          : updater.status === 'installing'
                            ? 'Aplicando e reiniciando…'
                            : updater.status === 'available'
                              ? 'Clique para baixar e reiniciar automaticamente'
                              : updater.status === 'uptodate'
                                ? 'Você já está na versão mais recente'
                                : updater.status === 'error'
                                  ? `Falha ao verificar: ${updater.error?.slice(0, 60)}`
                                  : 'Busca novas versões automaticamente'}
                    </small>
                  </span>
                </button>
              )}
              <ShortcutList />
            </div>
          )}
          <input
            ref={fileRef}
            type="file"
            accept="application/json"
            hidden
            onChange={(e) => e.target.files?.[0] && doImport(e.target.files[0])}
          />
        </div>

        <WindowControls />
      </nav>
      {googleOpen && <GoogleDialog onClose={() => setGoogleOpen(false)} />}
      {trashOpen && <TrashDialog onClose={() => setTrashOpen(false)} />}
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </>
  )
}
