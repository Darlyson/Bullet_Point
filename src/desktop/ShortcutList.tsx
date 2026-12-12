import { useEffect, useState } from 'react'
import { isDesktop } from '../lib/desktop'

interface Info {
  keys: string
  action: string
  ok: boolean
}

// Cache em memória para o menu `⋯` abrir instantaneamente sem re-consultar o Registro do Windows a cada clique
let cachedShortcuts: Info[] | null = null
let cachedAutostart: boolean | null = null

/** Atalhos globais e inicialização com o Windows (definidos em src-tauri/src/desktop.rs). */
export default function ShortcutList() {
  const [list, setList] = useState<Info[]>(() => cachedShortcuts ?? [])
  const [autostart, setAutostart] = useState<boolean>(() => cachedAutostart ?? false)

  useEffect(() => {
    if (!isDesktop()) return
    if (cachedShortcuts !== null && cachedAutostart !== null) return
    void (async () => {
      const { invoke } = await import('@tauri-apps/api/core')
      const [shortcuts, auto] = await Promise.all([
        invoke<Info[]>('shortcut_status').catch(() => []),
        invoke<boolean>('autostart_status').catch(() => false),
      ])
      cachedShortcuts = shortcuts
      cachedAutostart = auto
      setList(shortcuts)
      setAutostart(auto)
    })()
  }, [])

  async function toggleAutostart(next: boolean) {
    cachedAutostart = next
    setAutostart(next)
    const { invoke } = await import('@tauri-apps/api/core')
    const actual = await invoke<boolean>('set_autostart', { enabled: next }).catch(() => !next)
    cachedAutostart = actual
    setAutostart(actual)
  }

  if (list.length === 0) return null
  return (
    <div className="menu-section">
      <label className="check-row small" style={{ marginBottom: 8 }}>
        <input
          type="checkbox"
          checked={autostart}
          onChange={(e) => void toggleAutostart(e.target.checked)}
        />
        <span>Iniciar com o Windows (na bandeja)</span>
      </label>
      <h4>Atalhos globais</h4>
      <small className="muted">Funcionam mesmo com o app na bandeja.</small>
      <div className="shortcut-list">
        {list.map((s) => (
          <div key={s.keys} style={{ display: 'contents' }}>
            <kbd>{s.keys}</kbd>
            <span
              className={s.ok ? '' : 'off'}
              title={s.ok ? undefined : 'Outro programa já usa essa combinação (na versão de teste: o app instalado).'}
            >
              {s.action}
              {!s.ok && ' — em uso por outro programa'}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}
