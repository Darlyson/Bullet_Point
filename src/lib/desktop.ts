/** Utilidades para quando o app roda como desktop (Tauri). No navegador, não fazem nada. */

export const isDesktop = () => '__TAURI_INTERNALS__' in window

let shown = false

/** Mostra a janela do app (ela abre escondida para não piscar em branco, salvo se iniciou com --minimized). */
export async function showDesktopWindow() {
  if (shown || !isDesktop()) return
  shown = true
  const { invoke } = await import('@tauri-apps/api/core')
  const startHidden = await invoke<boolean>('should_start_hidden').catch(() => false)
  if (startHidden) return
  const { getCurrentWindow } = await import('@tauri-apps/api/window')
  await getCurrentWindow().show()
}
