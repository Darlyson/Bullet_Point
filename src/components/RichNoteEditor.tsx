import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type CSSProperties } from 'react'

export type RichFormatCmd =
  | 'p'
  | 'h1'
  | 'h2'
  | 'bold'
  | 'italic'
  | 'underline'
  | 'code'
  | 'ul'
  | 'check'
  | 'wikilink'
  | 'clear'

export interface RichEditorHandle {
  exec: (cmd: RichFormatCmd) => void
  insertEmoji: (emoji: string) => void
  focus: () => void
}

export interface RichActiveFormats {
  block: 'p' | 'h1' | 'h2'
  bold: boolean
  italic: boolean
  underline: boolean
  code: boolean
  ul: boolean
  check: boolean
}

export const DEFAULT_RICH_ACTIVE: RichActiveFormats = {
  block: 'p',
  bold: false,
  italic: false,
  underline: false,
  code: false,
  ul: false,
  check: false,
}

const QUICK_EMOJIS = [
  '📌', '🎯', '✅', '🔥', '💡', '📅', '⏰', '💻',
  '📚', '🎮', '🏋️', '☕', '💬', '⚡', '⭐', '🚀',
  '🎉', '❤️', '🎧', '📝', '🧠', '🎵', '🏠', '📍',
]

interface Props {
  noteId: string
  markdown: string
  onChange: (nextMarkdown: string) => void
  onActiveChange?: (active: RichActiveFormats) => void
  onOpenWikiLink?: (title: string) => void
  className?: string
  style?: CSSProperties
  placeholder?: string
}

const CHECK_RE = /^(\s*-\s*\[)([ xX])(\]\s*)(.*)$/

function escHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** Converte formatação inline Markdown (**negrito**, *itálico*, <u>sublinhado</u>, `código`, [[Link]]) para HTML visual. */
function inlineMdToHtml(text: string): string {
  const re = /(\[\[([^\]]+)\]\])|(\*\*([^*]+)\*\*)|(<u>([^<]+)<\/u>)|(\*([^*]+)\*)|(`([^`]+)`)/g
  let out = ''
  let last = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) out += escHtml(text.slice(last, m.index))
    if (m[2]) {
      const t = escHtml(m[2].trim())
      out += `<span class="md-wikilink rich-wikilink" data-wikilink="${t}" contenteditable="false">${t}</span>`
    } else if (m[4]) {
      out += `<strong>${escHtml(m[4])}</strong>`
    } else if (m[6]) {
      out += `<u>${escHtml(m[6])}</u>`
    } else if (m[8]) {
      out += `<em>${escHtml(m[8])}</em>`
    } else if (m[10]) {
      out += `<code class="md-code">${escHtml(m[10])}</code>`
    }
    last = m.index + m[0].length
  }
  if (last < text.length) out += escHtml(text.slice(last))
  return out || '<br>'
}

/** Converte Markdown leve do Bullet Point para HTML editável (WYSIWYG). */
function markdownToHtml(md: string): string {
  if (!md.trim()) return ''
  const lines = md.split('\n')
  const blocks: string[] = []
  let inList = false

  const closeList = () => {
    if (inList) {
      blocks.push('</ul>')
      inList = false
    }
  }

  for (const line of lines) {
    const check = line.match(CHECK_RE)
    if (check) {
      closeList()
      const checked = check[2].toLowerCase() === 'x'
      const body = check[4].trim() ? inlineMdToHtml(check[4]) : '<br>'
      blocks.push(
        `<div class="rich-check-row${checked ? ' done' : ''}" data-check="${checked ? '1' : '0'}">` +
          `<input type="checkbox" class="rich-check-box" contenteditable="false"${checked ? ' checked' : ''} />` +
          `<span class="rich-check-text">${body}</span>` +
          `</div>`,
      )
      continue
    }

    if (/^[-*]\s+/.test(line)) {
      if (!inList) {
        blocks.push('<ul>')
        inList = true
      }
      blocks.push(`<li>${inlineMdToHtml(line.replace(/^[-*]\s+/, ''))}</li>`)
      continue
    }

    closeList()

    if (!line.trim()) {
      blocks.push('<p><br></p>')
    } else if (line.startsWith('### ')) {
      blocks.push(`<h3>${inlineMdToHtml(line.slice(4))}</h3>`)
    } else if (line.startsWith('## ')) {
      blocks.push(`<h2>${inlineMdToHtml(line.slice(3))}</h2>`)
    } else if (line.startsWith('# ')) {
      blocks.push(`<h1>${inlineMdToHtml(line.slice(2))}</h1>`)
    } else if (line.startsWith('> ')) {
      blocks.push(`<blockquote>${inlineMdToHtml(line.slice(2))}</blockquote>`)
    } else {
      blocks.push(`<p>${inlineMdToHtml(line)}</p>`)
    }
  }

  closeList()
  return blocks.join('')
}

function inlineNodeToMd(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return (node.textContent ?? '').replace(/\u00a0/g, ' ')
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return ''
  const el = node as HTMLElement
  const tag = el.tagName.toLowerCase()

  if (tag === 'br') return ''
  if (tag === 'input') return ''
  if (el.dataset.wikilink) return `[[${el.dataset.wikilink}]]`

  const inner = Array.from(el.childNodes).map(inlineNodeToMd).join('')
  if (tag === 'strong' || tag === 'b') return inner ? `**${inner}**` : ''
  if (tag === 'em' || tag === 'i') return inner ? `*${inner}*` : ''
  if (tag === 'u') return inner ? `<u>${inner}</u>` : ''
  if (tag === 'code') return inner ? `\`${inner}\`` : ''
  return inner
}

/** Converte o DOM do editor visual de volta para Markdown limpo. */
function htmlToMarkdown(root: HTMLElement): string {
  const lines: string[] = []

  const walkBlock = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const txt = (node.textContent ?? '').replace(/\u00a0/g, ' ')
      if (txt.trim()) lines.push(txt)
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return
    const el = node as HTMLElement
    const tag = el.tagName.toLowerCase()

    if (el.classList.contains('rich-check-row') || el.dataset.check !== undefined) {
      const cb = el.querySelector<HTMLInputElement>('input[type="checkbox"]')
      const checked = cb ? cb.checked : el.dataset.check === '1'
      const textEl = el.querySelector('.rich-check-text')
      const txt = textEl ? Array.from(textEl.childNodes).map(inlineNodeToMd).join('').trim() : inlineNodeToMd(el).trim()
      lines.push(`- [${checked ? 'x' : ' '}] ${txt}`)
      return
    }

    if (tag === 'ul' || tag === 'ol') {
      for (const li of Array.from(el.children)) {
        if (li.tagName.toLowerCase() === 'li') {
          const txt = Array.from(li.childNodes).map(inlineNodeToMd).join('').trim()
          lines.push(`- ${txt}`)
        }
      }
      return
    }

    if (tag === 'h1') {
      const txt = Array.from(el.childNodes).map(inlineNodeToMd).join('').trim()
      lines.push(txt ? `# ${txt}` : '')
      return
    }
    if (tag === 'h2') {
      const txt = Array.from(el.childNodes).map(inlineNodeToMd).join('').trim()
      lines.push(txt ? `## ${txt}` : '')
      return
    }
    if (tag === 'h3') {
      const txt = Array.from(el.childNodes).map(inlineNodeToMd).join('').trim()
      lines.push(txt ? `### ${txt}` : '')
      return
    }
    if (tag === 'blockquote') {
      const txt = Array.from(el.childNodes).map(inlineNodeToMd).join('').trim()
      lines.push(txt ? `> ${txt}` : '')
      return
    }

    if (tag === 'p' || tag === 'div') {
      const hasBlockChild = Array.from(el.children).some((c) =>
        ['P', 'DIV', 'H1', 'H2', 'H3', 'UL', 'OL', 'BLOCKQUOTE'].includes(c.tagName),
      )
      if (hasBlockChild) {
        Array.from(el.childNodes).forEach(walkBlock)
      } else {
        const txt = Array.from(el.childNodes).map(inlineNodeToMd).join('')
        lines.push(txt)
      }
      return
    }

    const txt = inlineNodeToMd(el)
    if (txt) lines.push(txt)
  }

  Array.from(root.childNodes).forEach(walkBlock)

  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  return lines.join('\n')
}

/** Barra de formatação reutilizável (Notas + Descrição do Calendário). */
export function RichFormatToolbar({
  onExec,
  onInsertEmoji,
  active,
  compact = false,
  showWikiLink = true,
  rawMdMode,
  onToggleRawMd,
}: {
  onExec: (cmd: RichFormatCmd) => void
  onInsertEmoji: (emoji: string) => void
  active?: RichActiveFormats
  compact?: boolean
  showWikiLink?: boolean
  rawMdMode?: boolean
  onToggleRawMd?: () => void
}) {
  const [emojiOpen, setEmojiOpen] = useState(false)
  const fmt = active ?? DEFAULT_RICH_ACTIVE

  return (
    <div className={`notes-fmt-bar ${compact ? 'compact' : ''}`}>
      <select
        className="notes-size-select"
        value={fmt.block}
        title="Tamanho do texto"
        onChange={(e) => {
          const val = e.target.value as 'p' | 'h2' | 'h1'
          onExec(val)
        }}
      >
        <option value="p">Normal</option>
        <option value="h2">Médio (H2)</option>
        <option value="h1">Grande (H1)</option>
      </select>

      <button
        type="button"
        className={`notes-fmt-btn ${!rawMdMode && fmt.bold ? 'active' : ''}`}
        aria-pressed={!rawMdMode && fmt.bold}
        title="Negrito (Ctrl+B)"
        onMouseDown={(e) => {
          if (!rawMdMode) e.preventDefault()
        }}
        onClick={() => onExec('bold')}
      >
        <strong>B</strong>
      </button>
      <button
        type="button"
        className={`notes-fmt-btn ${!rawMdMode && fmt.italic ? 'active' : ''}`}
        aria-pressed={!rawMdMode && fmt.italic}
        title="Itálico (Ctrl+I)"
        onMouseDown={(e) => {
          if (!rawMdMode) e.preventDefault()
        }}
        onClick={() => onExec('italic')}
      >
        <em>I</em>
      </button>
      <button
        type="button"
        className={`notes-fmt-btn ${!rawMdMode && fmt.underline ? 'active' : ''}`}
        aria-pressed={!rawMdMode && fmt.underline}
        title="Sublinhado (Ctrl+U)"
        onMouseDown={(e) => {
          if (!rawMdMode) e.preventDefault()
        }}
        onClick={() => onExec('underline')}
      >
        <u>U</u>
      </button>
      <button
        type="button"
        className={`notes-fmt-btn ${!rawMdMode && fmt.code ? 'active' : ''}`}
        aria-pressed={!rawMdMode && fmt.code}
        title="Código"
        onMouseDown={(e) => {
          if (!rawMdMode) e.preventDefault()
        }}
        onClick={() => onExec('code')}
      >
        {'</>'}
      </button>
      <button
        type="button"
        className={`notes-fmt-btn ${!rawMdMode && fmt.ul ? 'active' : ''}`}
        aria-pressed={!rawMdMode && fmt.ul}
        title="Lista com marcadores"
        onMouseDown={(e) => {
          if (!rawMdMode) e.preventDefault()
        }}
        onClick={() => onExec('ul')}
      >
        •
      </button>
      <button
        type="button"
        className={`notes-fmt-btn ${!rawMdMode && fmt.check ? 'active' : ''}`}
        aria-pressed={!rawMdMode && fmt.check}
        title="Checklist"
        onMouseDown={(e) => {
          if (!rawMdMode) e.preventDefault()
        }}
        onClick={() => onExec('check')}
      >
        ☑
      </button>
      {showWikiLink && (
        <button
          type="button"
          className="notes-fmt-btn"
          title="Vincular outra nota ([[Nome]])"
          onMouseDown={(e) => {
            if (!rawMdMode) e.preventDefault()
          }}
          onClick={() => onExec('wikilink')}
        >
          [[Link]]
        </button>
      )}

      {/* Seletor rápido de emotes */}
      <div className="rich-emoji-wrap">
        <button
          type="button"
          className={`notes-fmt-btn ${emojiOpen ? 'active' : ''}`}
          title="Inserir emoji"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setEmojiOpen((v) => !v)}
        >
          ☺
        </button>
        {emojiOpen && (
          <div className="rich-emoji-pop" onMouseDown={(e) => e.preventDefault()}>
            {QUICK_EMOJIS.map((em) => (
              <button
                key={em}
                type="button"
                className="rich-emoji-item"
                onClick={() => {
                  onInsertEmoji(em)
                  setEmojiOpen(false)
                }}
              >
                {em}
              </button>
            ))}
          </div>
        )}
      </div>

      <button
        type="button"
        className="notes-fmt-btn"
        title="Remover formatação"
        onMouseDown={(e) => {
          if (!rawMdMode) e.preventDefault()
        }}
        onClick={() => onExec('clear')}
      >
        Tₓ
      </button>

      {onToggleRawMd && (
        <button
          type="button"
          className={`notes-fmt-btn ${rawMdMode ? 'active' : ''}`}
          style={{ marginLeft: 'auto' }}
          title={rawMdMode ? 'Voltar para editor visual (sem símbolos)' : 'Ver/editar código Markdown puro'}
          onClick={onToggleRawMd}
        >
          MD
        </button>
      )}
    </div>
  )
}

const RichNoteEditor = forwardRef<RichEditorHandle, Props>(function RichNoteEditor(
  { noteId, markdown, onChange, onActiveChange, onOpenWikiLink, className = '', style, placeholder },
  ref,
) {
  const editorRef = useRef<HTMLDivElement>(null)
  const lastEmittedRef = useRef<string>(markdown)
  const loadedNoteIdRef = useRef<string>('')
  const onActiveChangeRef = useRef(onActiveChange)

  useEffect(() => {
    onActiveChangeRef.current = onActiveChange
  })

  function syncActiveFormats() {
    const cb = onActiveChangeRef.current
    const el = editorRef.current
    if (!cb || !el) return
    const sel = window.getSelection()
    if (!sel || sel.rangeCount === 0 || !el.contains(sel.anchorNode)) return
    const anchorEl = sel.anchorNode instanceof HTMLElement ? sel.anchorNode : sel.anchorNode?.parentElement
    const block: 'p' | 'h1' | 'h2' = anchorEl?.closest('h1')
      ? 'h1'
      : anchorEl?.closest('h2')
        ? 'h2'
        : 'p'
    let bold = false
    let italic = false
    let underline = false
    let ul = false
    try {
      bold = document.queryCommandState('bold')
      italic = document.queryCommandState('italic')
      underline = document.queryCommandState('underline')
      ul = document.queryCommandState('insertUnorderedList')
    } catch {
      /* ignore */
    }
    const code = Boolean(anchorEl?.closest('code'))
    const check = Boolean(anchorEl?.closest('.rich-check-row'))
    cb({ block, bold, italic, underline, code, ul, check })
  }

  useEffect(() => {
    const onSel = () => syncActiveFormats()
    document.addEventListener('selectionchange', onSel)
    return () => document.removeEventListener('selectionchange', onSel)
  }, [])

  useEffect(() => {
    const el = editorRef.current
    if (!el) return
    const noteChanged = loadedNoteIdRef.current !== noteId
    if (noteChanged || markdown !== lastEmittedRef.current) {
      loadedNoteIdRef.current = noteId
      lastEmittedRef.current = markdown
      el.innerHTML = markdownToHtml(markdown)
    }
  }, [noteId, markdown])

  function emitNow() {
    const el = editorRef.current
    if (!el) return
    const md = htmlToMarkdown(el)
    lastEmittedRef.current = md
    onChange(md)
    syncActiveFormats()
  }

  function insertChecklistRow() {
    const el = editorRef.current
    if (!el) return
    el.focus()
    const sel = window.getSelection()
    const row = document.createElement('div')
    row.className = 'rich-check-row'
    row.dataset.check = '0'
    const cb = document.createElement('input')
    cb.type = 'checkbox'
    cb.className = 'rich-check-box'
    cb.contentEditable = 'false'
    const span = document.createElement('span')
    span.className = 'rich-check-text'
    span.appendChild(document.createElement('br'))
    row.appendChild(cb)
    row.appendChild(span)

    if (sel && sel.rangeCount > 0 && el.contains(sel.anchorNode)) {
      let block: Node | null = sel.anchorNode
      while (block && block.parentNode !== el) block = block.parentNode
      if (block && block.parentNode === el) {
        block.parentNode.insertBefore(row, block.nextSibling)
      } else {
        el.appendChild(row)
      }
    } else {
      el.appendChild(row)
    }

    const r = document.createRange()
    r.setStart(span, 0)
    r.collapse(true)
    sel?.removeAllRanges()
    sel?.addRange(r)
    emitNow()
  }

  function insertEmoji(emoji: string) {
    const el = editorRef.current
    if (!el) return
    el.focus()
    document.execCommand('insertText', false, emoji)
    emitNow()
  }

  function exec(cmd: RichFormatCmd) {
    const el = editorRef.current
    if (!el) return
    el.focus()

    if (cmd === 'bold') {
      document.execCommand('bold')
      emitNow()
      return
    }
    if (cmd === 'italic') {
      document.execCommand('italic')
      emitNow()
      return
    }
    if (cmd === 'underline') {
      document.execCommand('underline')
      emitNow()
      return
    }
    if (cmd === 'p' || cmd === 'h1' || cmd === 'h2') {
      const curTag = (document.queryCommandValue('formatBlock') || '').toLowerCase()
      const target = cmd === 'p' ? 'p' : curTag === cmd ? 'p' : cmd
      document.execCommand('formatBlock', false, target)
      emitNow()
      return
    }
    if (cmd === 'ul') {
      document.execCommand('insertUnorderedList')
      emitNow()
      return
    }
    if (cmd === 'check') {
      insertChecklistRow()
      return
    }
    if (cmd === 'clear') {
      document.execCommand('removeFormat')
      document.execCommand('formatBlock', false, 'p')
      // Se o cursor estiver dentro de um <code>, desenrola para texto puro
      const sel = window.getSelection()
      const codeEl = (sel?.anchorNode instanceof HTMLElement ? sel.anchorNode : sel?.anchorNode?.parentElement)?.closest(
        'code',
      )
      if (codeEl && el.contains(codeEl)) {
        codeEl.replaceWith(document.createTextNode(codeEl.textContent ?? ''))
      }
      emitNow()
      return
    }
    if (cmd === 'code') {
      const sel = window.getSelection()
      const selected = sel?.toString() || 'código'
      document.execCommand('insertHTML', false, `<code class="md-code">${escHtml(selected)}</code>&nbsp;`)
      emitNow()
      return
    }
    if (cmd === 'wikilink') {
      const sel = window.getSelection()
      const selected = sel?.toString().trim()
      const name = selected || prompt('Nome da nota para vincular:')?.trim()
      if (!name) return
      const safe = escHtml(name)
      document.execCommand(
        'insertHTML',
        false,
        `<span class="md-wikilink rich-wikilink" data-wikilink="${safe}" contenteditable="false">${safe}</span>&nbsp;`,
      )
      emitNow()
    }
  }

  useImperativeHandle(ref, () => ({
    exec,
    insertEmoji,
    focus: () => editorRef.current?.focus(),
  }))

  return (
    <div
      ref={editorRef}
      contentEditable
      suppressContentEditableWarning
      className={`rich-editor ${className}`}
      style={style}
      data-placeholder={placeholder ?? 'Comece a escrever…'}
      onInput={emitNow}
      onKeyUp={syncActiveFormats}
      onMouseUp={syncActiveFormats}
      onFocus={syncActiveFormats}
      onClick={(e) => {
        const target = e.target as HTMLElement
        if (target.classList.contains('rich-check-box') && target instanceof HTMLInputElement) {
          const row = target.closest<HTMLElement>('.rich-check-row')
          if (row) {
            row.dataset.check = target.checked ? '1' : '0'
            row.classList.toggle('done', target.checked)
          }
          emitNow()
          return
        }
        const wiki = target.closest<HTMLElement>('[data-wikilink]')
        if (wiki?.dataset.wikilink) {
          e.preventDefault()
          onOpenWikiLink?.(wiki.dataset.wikilink)
        }
      }}
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
          e.preventDefault()
          exec('bold')
          return
        }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'i') {
          e.preventDefault()
          exec('italic')
          return
        }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'u') {
          e.preventDefault()
          exec('underline')
          return
        }
        if (e.key === 'Enter') {
          const sel = window.getSelection()
          const anchor = sel?.anchorNode
          const row = (anchor instanceof HTMLElement ? anchor : anchor?.parentElement)?.closest<HTMLElement>(
            '.rich-check-row',
          )
          if (row) {
            e.preventDefault()
            const textEl = row.querySelector('.rich-check-text')
            if (!textEl?.textContent?.trim()) {
              const p = document.createElement('p')
              p.appendChild(document.createElement('br'))
              row.replaceWith(p)
              const r = document.createRange()
              r.setStart(p, 0)
              r.collapse(true)
              sel?.removeAllRanges()
              sel?.addRange(r)
              emitNow()
            } else {
              insertChecklistRow()
            }
          }
        }
      }}
      onPaste={(e) => {
        e.preventDefault()
        const text = e.clipboardData.getData('text/plain')
        document.execCommand('insertText', false, text)
        emitNow()
      }}
    />
  )
})

export default RichNoteEditor
