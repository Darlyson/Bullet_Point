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
const YT_CHROME_W = 26
const YT_DEFAULT_CHROME_H = 114
const YT_ASPECT = 16 / 9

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
  const [optimisticLayout, setOptimisticLayout] = useState<{ base: GridItem[]; next: GridItem[] } | null>(null)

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

  const colWidth = useMemo(() => {
    const usable = width - 2 * PAD_X - (GRID_COLS - 1) * MARGIN_X
    return Math.max(10, usable / GRID_COLS)
  }, [width])

  const winById = useMemo(() => new Map(ws.windows.map((w) => [w.id, w])), [ws.windows])

  /**
   * Calcula a altura real da "testa" (cabeçalho da janela + barra/chips do YouTube)
   * para manter a área do vídeo em 16:9 exato sem barras pretas laterais.
   */
  const measureYouTubeChromeH = useCallback((id: string): number => {
    const winEl = containerRef.current?.querySelector<HTMLElement>(`[data-win-id="${id}"]`)
    if (!winEl) return YT_DEFAULT_CHROME_H
    const wrapEl = winEl.querySelector<HTMLElement>('.yt-player-wrap:not(.audio-only), .yt-empty')
    if (wrapEl && wrapEl.clientHeight > 20) {
      return Math.max(60, winEl.clientHeight - wrapEl.clientHeight)
    }
    const headerH = winEl.querySelector<HTMLElement>('.win-header')?.offsetHeight ?? 31
    const topbarH = winEl.querySelector<HTMLElement>('.yt-topbar')?.offsetHeight ?? 28
    const chipsH = winEl.querySelector<HTMLElement>('.yt-quick-strip')?.offsetHeight ?? 0
    return headerH + 26 + topbarH + 6 + (chipsH > 0 ? chipsH + 6 : 0)
  }, [containerRef])

  /** Mantém o item do YouTube proporcional (16:9 + testa) ao redimensionar. */
  const snapYouTubeSize = useCallback(
    (item: LayoutItem, oldItem: LayoutItem | null): { w: number; h: number } | null => {
      const win = winById.get(item.i)
      if (!win || win.kind !== 'youtube' || win.config?.audioOnly || win.config?.sidePanel) return null

      const chromeH = measureYouTubeChromeH(item.i)
      const minW = item.minW ?? WINDOW_TYPES.youtube.size.minW
      const minH = item.minH ?? WINDOW_TYPES.youtube.size.minH
      const maxW = Math.max(minW, GRID_COLS - item.x)

      const outerW = (w: number) => w * colWidth + (w - 1) * MARGIN_X
      const outerH = (h: number) => h * rowHeight + (h - 1) * MARGIN_Y

      const rowsForW = (w: number) => {
        const videoW = Math.max(120, outerW(w) - YT_CHROME_W)
        const targetH = chromeH + videoW / YT_ASPECT
        return Math.round((targetH + MARGIN_Y) / (rowHeight + MARGIN_Y))
      }

      const colsForH = (h: number) => {
        const videoH = Math.max(68, outerH(h) - chromeH)
        const targetW = YT_CHROME_W + videoH * YT_ASPECT
        return Math.round((targetW + MARGIN_X) / (colWidth + MARGIN_X))
      }

      const draggedVerticalOnly = oldItem && item.w === oldItem.w && item.h !== oldItem.h
      let nextW: number
      let nextH: number

      if (draggedVerticalOnly) {
        nextH = Math.max(minH, Math.min(GRID_ROWS, item.h))
        nextW = Math.max(minW, Math.min(maxW, colsForH(nextH)))
        nextH = Math.max(minH, Math.min(GRID_ROWS, rowsForW(nextW)))
      } else {
        nextW = Math.max(minW, Math.min(maxW, item.w))
        nextH = rowsForW(nextW)
        if (nextH > GRID_ROWS) {
          nextH = GRID_ROWS
          nextW = Math.max(minW, Math.min(maxW, colsForH(nextH)))
        } else if (nextH < minH) {
          nextH = minH
          nextW = Math.max(minW, Math.min(maxW, colsForH(nextH)))
        }
      }

      return { w: nextW, h: nextH }
    },
    [winById, measureYouTubeChromeH, colWidth, rowHeight],
  )

  // Usa o layout otimista enquanto o Dexie ainda está gravando (elimina o flicker ao soltar resize/drag).
  const activeLayout = optimisticLayout && optimisticLayout.base === ws.layout ? optimisticLayout.next : ws.layout
  const layoutWithMaxH = useMemo(() => clampWindowMaxSize(activeLayout), [activeLayout])
  const maxBottom = useMemo(() => layoutWithMaxH.reduce((m, l) => Math.max(m, l.y + l.h), 0), [layoutWithMaxH])
  const needsScroll = maxBottom > GRID_ROWS

  const onLayoutChange = useCallback(
    (layout: Layout) => {
      const next: GridItem[] = clampWindowMaxSize(
        layout.map(({ i, x, y, w, h, minW, minH }) => ({ i, x, y, w, h, minW, minH })),
      )
      if (JSON.stringify(next) !== JSON.stringify(ws.layout)) {
        setOptimisticLayout({ base: ws.layout, next })
        void db.workspaces.update(ws.id, { layout: next })
      }
    },
    [ws.id, ws.layout],
  )

  /** Mede a altura compacta ideal (em linhas da grade) para o YouTube no modo Só Áudio. */
  const measureYouTubeAudioRows = useCallback(
    (id: string, minH: number): number => {
      const winEl = containerRef.current?.querySelector<HTMLElement>(`[data-win-id="${id}"]`)
      const headerH = winEl?.querySelector<HTMLElement>('.win-header')?.offsetHeight ?? 31
      const topbarH = winEl?.querySelector<HTMLElement>('.yt-topbar')?.offsetHeight ?? 28
      const upnextH = winEl?.querySelector<HTMLElement>('.yt-upnext-bar')?.offsetHeight ?? 0
      const chipsH = winEl?.querySelector<HTMLElement>('.yt-quick-strip')?.offsetHeight ?? 0
      const miniH = winEl?.querySelector<HTMLElement>('.yt-mini-player')?.offsetHeight || 126
      // padding vertical do .win-body (20px) + gaps entre blocos (6px cada) + pequena folga
      const gaps = 6 + (upnextH > 0 ? 6 : 0) + (chipsH > 0 ? 6 : 0)
      const targetPx = headerH + 22 + topbarH + upnextH + chipsH + miniH + gaps
      const rows = Math.ceil((targetPx + MARGIN_Y) / (rowHeight + MARGIN_Y))
      return Math.max(minH, Math.min(GRID_ROWS, rows))
    },
    [containerRef, rowHeight],
  )

  const wsId = ws.id
  const setConfig = useCallback(
    (id: string, patch: Record<string, unknown>) =>
      void db.transaction('rw', db.workspaces, async () => {
        const cur = await db.workspaces.get(wsId)
        if (!cur) return

        const targetWin = cur.windows.find((w) => w.id === id)
        const togglingAudio =
          targetWin?.kind === 'youtube' &&
          'audioOnly' in patch &&
          Boolean(patch.audioOnly) !== Boolean(targetWin.config?.audioOnly)

        let nextLayout = cur.layout
        let finalPatch = patch

        if (togglingAudio && targetWin) {
          const goingAudio = Boolean(patch.audioOnly)
          const item = cur.layout.find((l) => l.i === id)
          if (item) {
            const minH = item.minH ?? WINDOW_TYPES.youtube.size.minH
            if (goingAudio) {
              const compactH = measureYouTubeAudioRows(id, minH)
              finalPatch = { ...patch, videoH: item.h, videoW: item.w }
              nextLayout = clampWindowMaxSize(
                cur.layout.map((l) => (l.i === id ? { ...l, h: Math.min(l.h, compactH) } : l)),
              )
            } else {
              const savedH =
                typeof targetWin.config?.videoH === 'number'
                  ? targetWin.config.videoH
                  : WINDOW_TYPES.youtube.size.h
              const savedW =
                typeof targetWin.config?.videoW === 'number' ? targetWin.config.videoW : item.w
              const nextW = Math.min(GRID_COLS - item.x, savedW)
              const nextH = Math.max(minH, Math.min(GRID_ROWS, savedH))
              nextLayout = clampWindowMaxSize(
                cur.layout.map((l) => (l.i === id ? { ...l, w: nextW, h: nextH } : l)),
              )
            }
          }
        }

        await db.workspaces.update(wsId, {
          windows: cur.windows.map((w) => (w.id === id ? { ...w, config: { ...w.config, ...finalPatch } } : w)),
          ...(nextLayout !== cur.layout ? { layout: nextLayout } : {}),
        })
      }),
    [wsId, measureYouTubeAudioRows],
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

  const handleResize = (
    _layout: Layout,
    oldItem: LayoutItem | null,
    newItem: LayoutItem | null,
    placeholder: LayoutItem | null,
  ) => {
    if (!newItem) return
    const snapped = snapYouTubeSize(newItem, oldItem)
    if (!snapped) return
    newItem.w = snapped.w
    newItem.h = snapped.h
    if (placeholder) {
      placeholder.w = snapped.w
      placeholder.h = snapped.h
    }
  }

  const handleDragStop = (layout: Layout) => {
    stop()
    onLayoutChange(layout)
  }

  const handleResizeStop = (
    layout: Layout,
    oldItem: LayoutItem | null,
    newItem: LayoutItem | null,
  ) => {
    if (newItem) {
      const snapped = snapYouTubeSize(newItem, oldItem)
      if (snapped) {
        newItem.w = snapped.w
        newItem.h = snapped.h
      }
    }
    stop()
    onLayoutChange(layout)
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
          resizeConfig={{ enabled: !ws.locked, handles: ['se', 'sw', 'e', 's', 'w'] }}
          compactor={ws.snap === 'auto' ? verticalCompactor : free.compactor}
          onLayoutChange={onLayoutChange}
          onDragStart={start}
          onDragStop={handleDragStop}
          onResizeStart={start}
          onResize={handleResize}
          onResizeStop={handleResizeStop}
        >
          {ws.windows.map((w) => {
            const type = WINDOW_TYPES[w.kind]
            const maximized = maxId === w.id
            return (
              <div key={w.id} data-win-id={w.id} className={`win ${maximized ? 'win-max' : ''}`}>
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
