import { useCallback, useRef } from 'react'

/**
 * "Scroll suave": esconde a barra de rolagem quando o conteúdo passa do
 * espaço só por poucos pixels (imperceptível), mas mantém a rolagem normal
 * quando o conteúdo realmente não cabe.
 *
 * Uso: `const ref = useSoftScroll<HTMLDivElement>()` e `<div ref={ref}>`.
 * É um callback ref, então funciona também em elementos que aparecem e
 * somem (ex.: painel lateral que pode ser ocultado).
 */
export function useSoftScroll<T extends HTMLElement>(tolerance = 14) {
  const cleanup = useRef<(() => void) | null>(null)

  return useCallback(
    (el: T | null) => {
      cleanup.current?.()
      cleanup.current = null
      if (!el) return

      let raf = 0
      const check = () => {
        cancelAnimationFrame(raf)
        raf = requestAnimationFrame(() => {
          const over = el.scrollHeight - el.clientHeight
          const soft = over > 0 && over <= tolerance
          el.classList.toggle('soft-noscroll', soft)
          if (soft) el.scrollTop = 0
        })
      }

      const ro = new ResizeObserver(check)
      const observeChildren = () => {
        ro.observe(el)
        for (const child of Array.from(el.children)) ro.observe(child)
      }
      observeChildren()

      const mo = new MutationObserver(() => {
        observeChildren()
        check()
      })
      mo.observe(el, { childList: true, subtree: true })
      check()

      cleanup.current = () => {
        cancelAnimationFrame(raf)
        ro.disconnect()
        mo.disconnect()
      }
    },
    [tolerance],
  )
}
