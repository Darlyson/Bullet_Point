import { memo, Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import ReactGridLayout, { useContainerWidth, verticalCompactor, type Layout, type LayoutItem } from 'react-grid-layout'
import { db, type GridItem, type WindowInstance, type Workspace } from '../db/db'
import {
  clampWindowMaxSize,
  createFreeCompactor,
  GRID_COLS,
  GRID_ROWS,
  hasOverlap,
  organizeWorkspace,
  removeWindow,
} from '../lib/workspaces'
import { WINDOW_TYPES } from '../windows/registry'
import { useSoftScroll } from '../lib/useSoftScroll'

const MARGIN_X = 8
const MARGIN_Y = 8
const PAD_X = 10
const PAD_Y = 10

/**
 * Conteúdo de uma janela. Memoizado: arrastar, redimensionar ou maximizar
 * não redesenha o conteúdo das janelas, só quando os dados delas mudam.
 */
const WindowBody = memo(function WindowBody({
  win,
  setConfig,
}: {
  win: WindowInstance
  setConfig: (id: string, patch: Record<string, unknown>) => void
}) {
  const Comp = WINDOW_TYPES[win.kind].component
  const set = useCallback((p: Record<string, unknown>) => setConfig(win.id, p), [setConfig, win.id])
  const scrollRef = useSoftScroll<HTMLDivElement>(18)
  return (
    <div ref={scrollRef} className="win-body">
      <Suspense fallback={<div className="muted">Carregando…</div>}>
        <Comp win={win} setConfig={set} />
      </Suspense>
    </div>
  )
}, sameWindow)

// O banco devolve objetos novos a cada gravação do layout; compara pelo conteúdo.
function sameWindow(
  a: { win: WindowInstance; setConfig: unknown },
  b: { win: WindowInstance; setConfig: unknown },
) {
  return (
    a.setConfig === b.setConfig &&
    a.win.id === b.win.id &&
    a.win.kind === b.win.kind &&
    JSON.stringify(a.win.config) === JSON.stringify(b.win.config)
  )
}

/**
 * A "mesa" do app:
 * - Cada janela pode ter no máximo a altura de 1 tela (maxH = 28 linhas).
 * - Se todas as janelas couberem dentro da altura da tela (<= 28 linhas),
 *   preenchem a tela exata SEM barra de rolagem lateral.
 * - Se o usuário empilhar janelas ultrapassando a altura da tela (> 28 linhas),
 *   a barra de rolagem vertical é ativada normalmente.
 */
export default function WorkspaceCanvas({ ws }: { ws: Workspace }) {
  const { width, containerRef, mounted } = useContainerWidth()
  const [canvasHeight, setCanvasHeight] = useState(() => window.innerHeight - 46)
  const [interacting, setInteracting] = useState(false)
  const [maxId, setMaxId] = useState<string | null>(null)
  const [resizingApp, setResizingApp] = useState(false)

  // Layout salvo com janelas sobrepostas? Arruma ao abrir.
  useEffect(() => {
    if (hasOverlap(ws.layout)) void organizeWorkspace(ws)
  }, [ws])

  // Mede a altura exata da mesa para que 28 linhas = 100% da altura visível da tela.
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const updateHeight = () => {
      if (el.clientHeight > 0) setCanvasHeight(el.clientHeight)
    }
    updateHeight()
    const ro = new ResizeObserver(updateHeight)
    ro.observe(el)
    return () => ro.disconnect()
  }, [containerRef, mounted])

  // Enquanto o app (janela do Windows) muda de tamanho, desliga as animações.
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>
    const onResize = () => {
      setResizingApp(true)
      clearTimeout(t)
      t = setTimeout(() => setResizingApp(false), 250)
    }
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      clearTimeout(t)
    }
  }, [])

  const rowHeight = useMemo(() => {
    const usable = canvasHeight - 2 * PAD_Y - (GRID_ROWS - 1) * MARGIN_Y - 2
    return Math.max(14, usable / GRID_ROWS)
  }, [canvasHeight])

  const layoutWithMaxH = useMemo(() => clampWindowMaxSize(ws.layout), [ws.layout])
  const maxBottom = useMemo(() => layoutWithMaxH.reduce((m, l) => Math.max(m, l.y + l.h), 0), [layoutWithMaxH])
  const needsScroll = maxBottom > GRID_ROWS

  const onLayoutChange = useCallback(
    (layout: Layout) => {
      const next: GridItem[] = clampWindowMaxSize(
        layout.map(({ i, x, y, w, h, minW, minH }) => ({ i, x, y, w, h, minW, minH })),
      )
      if (JSON.stringify(next) !== JSON.stringify(ws.layout)) {
        void db.workspaces.update(ws.id, { layout: next })
      }
    },
    [ws.id, ws.layout],
  )

  const wsId = ws.id
  const setConfig = useCallback(
    (id: string, patch: Record<string, unknown>) =>
      void db.transaction('rw', db.workspaces, async () => {
        const cur = await db.workspaces.get(wsId)
        if (!cur) return
        await db.workspaces.update(wsId, {
          windows: cur.windows.map((w) => (w.id === id ? { ...w, config: { ...w.config, ...patch } } : w)),
        })
      }),
    [wsId],
  )

  const free = useMemo(() => createFreeCompactor(), [])

  const start = (layout: Layout, item: LayoutItem | null) => {
    if (item) free.begin(layout, item.i)
    setInteracting(true)
  }
  const stop = () => {
    free.end()
    setInteracting(false)
  }

  return (
    <div
      ref={containerRef}
      className={`canvas ${needsScroll ? 'scrollable' : ''} ${interacting ? 'interacting' : ''} ${ws.locked ? 'locked' : ''} ${resizingApp || !mounted ? 'no-anim' : ''}`}
    >
      {ws.windows.length === 0 && (
        <div className="canvas-empty">
          Espaço vazio. Use <strong>+ Janela</strong> no topo para adicionar módulos.
        </div>
      )}
      {mounted && (
        <ReactGridLayout
          width={width}
          layout={layoutWithMaxH}
          gridConfig={{
            cols: GRID_COLS,
            rowHeight,
            margin: [MARGIN_X, MARGIN_Y],
            containerPadding: [PAD_X, PAD_Y],
          }}
          dragConfig={{ enabled: !ws.locked, handle: '.win-header', cancel: '.no-drag' }}
          resizeConfig={{ enabled: !ws.locked, handles: ['se', 'e', 's', 'w'] }}
          compactor={ws.snap === 'auto' ? verticalCompactor : free.compactor}
          onLayoutChange={onLayoutChange}
          onDragStart={start}
          onDragStop={stop}
          onResizeStart={start}
          onResizeStop={stop}
        >
          {ws.windows.map((w) => {
            const type = WINDOW_TYPES[w.kind]
            const maximized = maxId === w.id
            return (
              <div key={w.id} className={`win ${maximized ? 'win-max' : ''}`}>
                <header className="win-header" onDoubleClick={() => setMaxId(maximized ? null : w.id)}>
                  <span className="win-icon">{type.icon}</span>
                  <span className="win-title">{type.title}</span>
                  <span className="win-buttons no-drag">
                    <button
                      className="icon-btn ghost"
                      title={maximized ? 'Restaurar' : 'Maximizar'}
                      onClick={() => setMaxId(maximized ? null : w.id)}
                    >
                      {maximized ? '❐' : '□'}
                    </button>
                    <button
                      className="icon-btn ghost"
                      title="Fechar janela"
                      onClick={() => {
                        if (maximized) setMaxId(null)
                        void removeWindow(ws, w.id)
                      }}
                    >
                      ✕
                    </button>
                  </span>
                </header>
                <WindowBody win={w} setConfig={setConfig} />
              </div>
            )
          })}
        </ReactGridLayout>
      )}
      {maxId && <div className="max-backdrop" onClick={() => setMaxId(null)} />}
    </div>
  )
}
