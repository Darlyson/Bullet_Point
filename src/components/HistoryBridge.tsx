import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { installHistoryHooks, onHistoryToast, redo, undo } from '../lib/history'

function isEditableElement(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false
  const tag = el.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (el.isContentEditable || el.closest('[contenteditable="true"]')) return true
  return false
}

/**
 * Instala os hooks de histórico/lixeira no Dexie, captura Ctrl+Z / Ctrl+Y globalmente
 * (quando fora de campos de texto) e exibe um toast discreto de confirmação.
 */
export default function HistoryBridge() {
  const [toast, setToast] = useState<string | null>(null)

  useEffect(() => {
    installHistoryHooks()
  }, [])

  useEffect(() => {
    let timer: number | null = null
    const off = onHistoryToast((msg) => {
      setToast(msg)
      if (timer !== null) window.clearTimeout(timer)
      timer = window.setTimeout(() => setToast(null), 2200)
    })
    return () => {
      off()
      if (timer !== null) window.clearTimeout(timer)
    }
  }, [])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return
      if (isEditableElement(e.target)) return
      const key = e.key.toLowerCase()
      if (key === 'z' && !e.shiftKey) {
        e.preventDefault()
        void undo()
        return
      }
      if (key === 'y' || (key === 'z' && e.shiftKey)) {
        e.preventDefault()
        void redo()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  if (!toast) return null
  return createPortal(<div className="history-toast">{toast}</div>, document.body)
}
