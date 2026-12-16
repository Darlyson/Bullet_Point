import { useEffect, useState } from 'react'
import { isDesktop } from '../lib/desktop'

interface Info {
  id: string
  keys: string
  action: string
  ok: boolean
}

// Cache em memória para o menu `⋯` abrir instantaneamente sem re-consultar o Registro do Windows a cada clique
let cachedShortcuts: Info[] | null = null
let cachedAutostart: boolean | null = null

/** Converte um KeyboardEvent em string de atalho aceita pelo Tauri (ex.: "Ctrl+Shift+Space"). */
function formatShortcutEvent(e: KeyboardEvent): string | null {
  const mods: string[] = []
  if (e.ctrlKey) mods.push('Ctrl')
  if (e.altKey) mods.push('Alt')
  if (e.shiftKey) mods.push('Shift')
  if (e.metaKey) mods.push('Super')
  if (mods.length === 0) return null

  const code = e.code
  if (
    code === 'ControlLeft' ||
    code === 'ControlRight' ||
    code === 'AltLeft' ||
    code === 'AltRight' ||
    code === 'ShiftLeft' ||
    code === 'ShiftRight' ||
    code === 'MetaLeft' ||
    code === 'MetaRight'
  ) {
    return null
  }

  let keyName: string | null = null
  if (/^Key[A-Z]$/.test(code)) keyName = code.slice(3)
  else if (/^Digit[0-9]$/.test(code)) keyName = code.slice(5)
  else if (/^F([1-9]|1[0-2])$/.test(code)) keyName = code
  else if (code === 'Space') keyName = 'Space'
  else if (code === 'Tab' || code === 'Enter' || code === 'Backspace' || code === 'Insert' || code === 'Delete') {
    keyName = code
  } else if (code.startsWith('Arrow')) keyName = code.slice(5)
  else if (code === 'Home' || code === 'End' || code === 'PageUp' || code === 'PageDown') keyName = code

  if (!keyName) return null
  return [...mods, keyName].join('+')
}

/** Atalhos globais (configuráveis) e inicialização com o Windows (definidos em src-tauri/src/desktop.rs). */
export default function ShortcutList() {
  const [list, setList] = useState<Info[]>(() => cachedShortcuts ?? [])
  const [autostart, setAutostart] = useState<boolean>(() => cachedAutostart ?? false)
  const [recordingId, setRecordingId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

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

  useEffect(() => {
    if (!recordingId) return
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Escape') {
        setRecordingId(null)
        setError(null)
        return
      }
      const combo = formatShortcutEvent(e)
      if (!combo) return
      const targetId = recordingId
      setRecordingId(null)
      setError(null)
      void (async () => {
        try {
          const { invoke } = await import('@tauri-apps/api/core')
          const updated = await invoke<Info[]>('set_shortcut', { id: targetId, keys: combo })
          cachedShortcuts = updated
          setList(updated)
        } catch (err) {
          setError(err instanceof Error ? err.message : String(err))
        }
      })()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [recordingId])

  async function toggleAutostart(next: boolean) {
    cachedAutostart = next
    setAutostart(next)
    const { invoke } = await import('@tauri-apps/api/core')
    const actual = await invoke<boolean>('set_autostart', { enabled: next }).catch(() => !next)
    cachedAutostart = actual
    setAutostart(actual)
  }

  async function doReset() {
    setRecordingId(null)
    setError(null)
    try {
      const { invoke } = await import('@tauri-apps/api/core')
      const updated = await invoke<Info[]>('reset_shortcuts')
      cachedShortcuts = updated
      setList(updated)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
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
      <div className="row between" style={{ marginBottom: 2 }}>
        <h4>Atalhos globais</h4>
        <button
          type="button"
          className="ghost"
          style={{ fontSize: 10, padding: '1px 5px', height: 'auto', minHeight: 0 }}
          onClick={() => void doReset()}
          title="Voltar todos os atalhos para o padrão"
        >
          Restaurar padrão
        </button>
      </div>
      <small className="muted">Clique na tecla para gravar outro atalho (Esc cancela).</small>
      {error && (
        <div className="small" style={{ color: 'var(--err)', marginTop: 4 }}>
          {error}
        </div>
      )}
      <div className="shortcut-list">
        {list.map((s) => {
          const isRec = recordingId === s.id
          return (
            <div key={s.id} style={{ display: 'contents' }}>
              <button
                type="button"
                className={`kbd-btn ${isRec ? 'recording' : ''}`}
                onClick={(e) => {
                  e.stopPropagation()
                  setError(null)
                  setRecordingId(isRec ? null : s.id)
                }}
                title={isRec ? 'Pressione a nova combinação (ex.: Ctrl+Alt+B) ou Esc' : 'Clique para alterar este atalho'}
              >
                <kbd>{isRec ? 'Pressione…' : s.keys}</kbd>
              </button>
              <span
                className={s.ok ? '' : 'off'}
                title={s.ok ? undefined : 'Outro programa já usa essa combinação (na versão de teste: o app instalado).'}
              >
                {s.action}
                {!s.ok && ' — em uso'}
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}
