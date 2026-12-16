import type { ReactNode } from 'react'

export const CHECK_RE = /^(\s*-\s*\[)([ xX])(\]\s*)(.*)$/

interface RenderOptions {
  onToggleCheck: (lineIndex: number) => void
  onSendToToday: (text: string) => void
  onFocusItem?: (text: string) => void
  onOpenWikiLink: (title: string) => void
  onOpenExternal: (url: string) => void
}

/** Renderiza formatação inline segura (React nodes, sem innerHTML): **negrito**, *itálico*, <u>sublinhado</u>, `código`, [[Link]] e URLs. */
function renderInline(text: string, opts: RenderOptions): ReactNode[] {
  const tokens: ReactNode[] = []
  const re = /(\[\[([^\]]+)\]\])|(\*\*([^*]+)\*\*)|(\*([^*]+)\*)|(<u>([^<]+)<\/u>)|(`([^`]+)`)|(https?:\/\/[^\s)]+)/g
  let last = 0
  let key = 0
  let m: RegExpExecArray | null

  while ((m = re.exec(text)) !== null) {
    if (m.index > last) tokens.push(text.slice(last, m.index))
    if (m[2]) {
      const target = m[2].trim()
      tokens.push(
        <button
          key={key++}
          type="button"
          className="md-wikilink"
          onClick={() => opts.onOpenWikiLink(target)}
          title={`Abrir ou criar nota "${target}"`}
        >
          {target}
        </button>,
      )
    } else if (m[4]) {
      tokens.push(<strong key={key++}>{m[4]}</strong>)
    } else if (m[6]) {
      tokens.push(<em key={key++}>{m[6]}</em>)
    } else if (m[8]) {
      tokens.push(<u key={key++}>{m[8]}</u>)
    } else if (m[10]) {
      tokens.push(
        <code key={key++} className="md-code">
          {m[10]}
        </code>,
      )
    } else if (m[11]) {
      const url = m[11]
      tokens.push(
        <button
          key={key++}
          type="button"
          className="md-link"
          onClick={() => opts.onOpenExternal(url)}
          title={`Abrir ${url}`}
        >
          {url}
        </button>,
      )
    }
    last = m.index + m[0].length
  }

  if (last < text.length) tokens.push(text.slice(last))
  return tokens
}

/** Renderiza uma prévia de 1 linha já formatada (negrito, itálico, código) para os cards da lista de notas. */
export function renderSnippet(content: string): ReactNode {
  const first = content
    .split('\n')
    .map((l) => l.replace(/^#+\s+|^-\s*\[[ xX]\]\s+|^[-*>]\s+/, '').trim())
    .find(Boolean)
  if (!first) return 'Sem conteúdo'

  const tokens: ReactNode[] = []
  const re = /(\[\[([^\]]+)\]\])|(\*\*([^*]+)\*\*)|(\*([^*]+)\*)|(<u>([^<]+)<\/u>)|(`([^`]+)`)/g
  let last = 0
  let key = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(first)) !== null) {
    if (m.index > last) tokens.push(first.slice(last, m.index))
    if (m[2]) tokens.push(<span key={key++} className="md-snippet-link">{m[2]}</span>)
    else if (m[4]) tokens.push(<strong key={key++}>{m[4]}</strong>)
    else if (m[6]) tokens.push(<em key={key++}>{m[6]}</em>)
    else if (m[8]) tokens.push(<u key={key++}>{m[8]}</u>)
    else if (m[10]) tokens.push(<code key={key++} className="md-code">{m[10]}</code>)
    last = m.index + m[0].length
  }
  if (last < first.length) tokens.push(first.slice(last))
  return tokens
}

/** Renderiza Markdown leve linha a linha com checklists clicáveis e [[WikiLinks]]. */
export function renderMarkdown(content: string, opts: RenderOptions): ReactNode {
  const lines = content.split('\n')
  return (
    <div className="md-preview">
      {lines.map((line, idx) => {
        if (!line.trim()) return <div key={idx} className="md-spacer" />

        const check = line.match(CHECK_RE)
        if (check) {
          const checked = check[2].toLowerCase() === 'x'
          const itemText = check[4]
          return (
            <div key={idx} className={`md-check-row ${checked ? 'done' : ''}`}>
              <label className="row tight" style={{ flex: 1, minWidth: 0, cursor: 'pointer' }}>
                <input type="checkbox" checked={checked} onChange={() => opts.onToggleCheck(idx)} />
                <span>{renderInline(itemText || '(sem texto)', opts)}</span>
              </label>
              {!checked && itemText.trim() && (
                <span className="row tight">
                  {opts.onFocusItem && (
                    <button
                      type="button"
                      className="chip yt-cat-pill md-send-today"
                      title="Iniciar Foco com este item"
                      onClick={() => opts.onFocusItem?.(itemText.trim())}
                    >
                      ▶
                    </button>
                  )}
                  <button
                    type="button"
                    className="chip yt-cat-pill md-send-today"
                    title="Enviar esta tarefa para o Diário de hoje"
                    onClick={() => opts.onSendToToday(itemText.trim())}
                  >
                    → Hoje
                  </button>
                </span>
              )}
            </div>
          )
        }

        if (line.startsWith('### ')) {
          return (
            <h4 key={idx} className="md-h3">
              {renderInline(line.slice(4), opts)}
            </h4>
          )
        }
        if (line.startsWith('## ')) {
          return (
            <h3 key={idx} className="md-h2">
              {renderInline(line.slice(3), opts)}
            </h3>
          )
        }
        if (line.startsWith('# ')) {
          return (
            <h2 key={idx} className="md-h1">
              {renderInline(line.slice(2), opts)}
            </h2>
          )
        }
        if (line.startsWith('> ')) {
          return (
            <blockquote key={idx} className="md-quote">
              {renderInline(line.slice(2), opts)}
            </blockquote>
          )
        }
        if (/^[-*]\s+/.test(line)) {
          return (
            <div key={idx} className="md-bullet">
              <span className="muted">•</span>
              <span>{renderInline(line.replace(/^[-*]\s+/, ''), opts)}</span>
            </div>
          )
        }
        if (/^---+$/.test(line.trim())) {
          return <hr key={idx} className="md-hr" />
        }

        return (
          <p key={idx} className="md-p">
            {renderInline(line, opts)}
          </p>
        )
      })}
    </div>
  )
}
