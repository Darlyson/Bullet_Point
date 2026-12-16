import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db'
import { onOpenNoteByTitle, toISODate, uid } from '../lib/date'
import { CHECK_RE, renderMarkdown, renderSnippet } from '../lib/markdown'
import { TopicSelect, useTopics } from '../components/topics'
import RichNoteEditor, {
  DEFAULT_RICH_ACTIVE,
  RichFormatToolbar,
  type RichActiveFormats,
  type RichEditorHandle,
  type RichFormatCmd,
} from '../components/RichNoteEditor'
import { inTopic, useTopicFilter } from '../topics/context'
import { useFocus } from '../focus/FocusContext'
import { IconClose } from './YouTubeIcons'
import type { WindowProps } from './types'

interface NoteTemplate {
  id: string
  label: string
  title: string
  content: string
}

const TEMPLATES: NoteTemplate[] = [
  { id: 'blank', label: 'Nota em branco', title: 'Nova nota', content: '' },
  {
    id: 'checklist',
    label: 'Checklist / Projeto',
    title: 'Novo projeto',
    content: '# Objetivo\n\n## Passos\n- [ ] Definir escopo\n- [ ] Primeira entrega\n- [ ] Revisar resultado\n\n## Notas\n- ',
  },
  {
    id: 'meeting',
    label: 'Reunião',
    title: 'Ata de reunião',
    content: '# Reunião\n**Participantes:** \n\n## Pauta\n- \n\n## Decisões\n- \n\n## Próximos passos\n- [ ] ',
  },
  {
    id: 'books',
    label: 'Livros / Estudos',
    title: 'Lista de leitura',
    content: '# Leituras & Estudos\n\n## Em andamento\n- [ ] \n\n## Fila\n- [ ] \n\n## Insights\n> ',
  },
  {
    id: 'weekly',
    label: 'Revisão Semanal',
    title: 'Revisão semanal',
    content: '# Revisão da Semana\n\n## O que funcionou bem\n- \n\n## O que melhorar\n- \n\n## Top 3 da próxima semana\n- [ ] \n- [ ] \n- [ ] ',
  },
]

interface PaperTheme {
  id: string
  label: string
  bg: string
  border: string
  light?: boolean
}

const PAPER_COLORS: PaperTheme[] = [
  // Tons escuros
  { id: '', label: 'Padrão', bg: 'transparent', border: 'var(--border)' },
  { id: '#1b2a40', label: 'Azul Noite', bg: '#1b2a40', border: 'rgba(98, 165, 250, 0.35)' },
  { id: '#1b3026', label: 'Verde Musgo', bg: '#1b3026', border: 'rgba(72, 187, 120, 0.35)' },
  { id: '#352a1b', label: 'Âmbar Escuro', bg: '#352a1b', border: 'rgba(250, 178, 25, 0.38)' },
  { id: '#29203c', label: 'Roxo Noite', bg: '#29203c', border: 'rgba(167, 139, 250, 0.38)' },
  // Tons médios / papel ("meio do caminho", alto contraste confortável)
  { id: '#b8afa0', label: 'Papel Creme', bg: '#b8afa0', border: 'rgba(255, 255, 255, 0.28)', light: true },
  { id: '#adb6c2', label: 'Cinza Papel', bg: '#adb6c2', border: 'rgba(255, 255, 255, 0.28)', light: true },
  { id: '#9fb8a8', label: 'Verde Sálvia', bg: '#9fb8a8', border: 'rgba(255, 255, 255, 0.28)', light: true },
  { id: '#9db3cc', label: 'Azul Névoa', bg: '#9db3cc', border: 'rgba(255, 255, 255, 0.28)', light: true },
  { id: '#b3a7c7', label: 'Lavanda Suave', bg: '#b3a7c7', border: 'rgba(255, 255, 255, 0.28)', light: true },
]

function formatShortUpdated(ts: number): string {
  const d = new Date(ts)
  const today = toISODate()
  const iso = toISODate(d)
  const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  if (iso === today) return hhmm
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}`
}

export default function NotesWindow({ win, setConfig }: WindowProps) {
  const noteId = (win.config?.noteId as string) ?? ''
  const global = useTopicFilter().topicId
  const focus = useFocus()
  const filter = global || ((win.config?.topicId as string) ?? '')
  const showSidebarPref = win.config?.showSidebar !== false
  const [search, setSearch] = useState('')
  const [previewMode, setPreviewMode] = useState(true)
  const [rawMdMode, setRawMdMode] = useState(false)
  const [activeFmt, setActiveFmt] = useState<RichActiveFormats>(DEFAULT_RICH_ACTIVE)
  const [showTemplates, setShowTemplates] = useState(false)
  const [showPaperMenu, setShowPaperMenu] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [toast, setToast] = useState<string | null>(null)

  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const richRef = useRef<RichEditorHandle>(null)
  const { byId } = useTopics()

  const rawNotes = useLiveQuery(() => db.notes.toArray(), []) ?? []
  const notes = [...rawNotes].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt - a.updatedAt)
  const visible = notes.filter(
    (n) =>
      inTopic(n.topicId, filter) &&
      (!search || (n.title + ' ' + n.content).toLowerCase().includes(search.toLowerCase())),
  )
  const current = notes.find((n) => n.id === noteId)

  // Auto-cancela confirmação de exclusão após 4 segundos ou ao trocar de nota
  useEffect(() => {
    setConfirmDelete(false)
  }, [noteId])

  useEffect(() => {
    if (!confirmDelete) return
    const t = window.setTimeout(() => setConfirmDelete(false), 4000)
    return () => window.clearTimeout(t)
  }, [confirmDelete])

  // Edição em estado local (evita o cursor "pular" enquanto o banco salva).
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [loadedId, setLoadedId] = useState('')
  if (current && current.id !== loadedId) {
    setLoadedId(current.id)
    setTitle(current.title)
    setContent(current.content)
  }

  function showToastMsg(msg: string) {
    setToast(msg)
    window.setTimeout(() => setToast(null), 2000)
  }

  function save(patch: { title?: string; content?: string; topicId?: string; pinned?: boolean; color?: string }) {
    if (!current) return
    const now = new Date().getTime()
    void db.notes.update(current.id, { ...patch, updatedAt: now })
  }

  async function createFromTemplate(tpl: NoteTemplate = TEMPLATES[0]) {
    const id = uid()
    const now = new Date().getTime()
    await db.notes.add({
      id,
      title: tpl.title,
      content: tpl.content,
      topicId: filter || undefined,
      pinned: false,
      createdAt: now,
      updatedAt: now,
    })
    setConfig({ noteId: id })
    setShowTemplates(false)
    setPreviewMode(false)
  }

  async function confirmRemoveNote() {
    if (!current) return
    const idToDelete = current.id
    setConfirmDelete(false)
    await db.notes.delete(idToDelete)
    setConfig({ noteId: undefined })
  }

  function toggleChecklistLine(lineIndex: number) {
    const lines = content.split('\n')
    const line = lines[lineIndex]
    if (line === undefined) return
    const m = line.match(CHECK_RE)
    if (!m) return
    const nextMark = m[2].toLowerCase() === 'x' ? ' ' : 'x'
    lines[lineIndex] = `${m[1]}${nextMark}${m[3]}${m[4]}`
    const next = lines.join('\n')
    setContent(next)
    save({ content: next })
  }

  async function sendChecklistToToday(itemText: string) {
    if (!itemText.trim()) return
    await db.bullets.add({
      id: uid(),
      date: toISODate(),
      type: 'task',
      status: 'open',
      text: itemText.trim(),
      topicId: current?.topicId || filter || undefined,
      createdAt: new Date().getTime(),
    })
    showToastMsg(`"${itemText.slice(0, 28)}" enviado para Hoje`)
  }

  function focusChecklistItem(itemText: string) {
    const clean = itemText.trim()
    if (!clean) return
    const nextTopic = current?.topicId || filter || focus.state.topicId
    const wasIdle = focus.state.status === 'idle'
    focus.update({
      mode: focus.state.mode === 'break' ? 'pomodoro' : focus.state.mode,
      label: clean,
      topicId: nextTopic,
      taskId: '',
    })
    if (wasIdle) focus.start()
    showToastMsg(wasIdle ? `Foco iniciado: "${clean.slice(0, 24)}"` : `Carregado no Foco: "${clean.slice(0, 22)}"`)
  }

  async function openOrCreateWikiLink(targetTitle: string) {
    const clean = targetTitle.trim()
    if (!clean) return
    const found = notes.find((n) => n.title.trim().toLowerCase() === clean.toLowerCase())
    if (found) {
      setConfig({ noteId: found.id })
      setPreviewMode(true)
      return
    }
    const id = uid()
    const now = new Date().getTime()
    await db.notes.add({
      id,
      title: clean,
      content: `# ${clean}\n\n`,
      topicId: current?.topicId || filter || undefined,
      pinned: false,
      createdAt: now,
      updatedAt: now,
    })
    setConfig({ noteId: id })
    setPreviewMode(false)
    showToastMsg(`Nota "${clean}" criada`)
  }

  async function openExternalUrl(url: string) {
    if ('__TAURI_INTERNALS__' in window) {
      try {
        const { openUrl } = await import('@tauri-apps/plugin-opener')
        await openUrl(url)
        return
      } catch {
        /* fallback */
      }
    }
    window.open(url, '_blank', 'noopener,noreferrer')
  }

  /** Aplica formatação Markdown na seleção atual do textarea. */
  function applyFormat(prefix: string, suffix = '', linePrefix = false) {
    const ta = textareaRef.current
    if (!ta) return
    const start = ta.selectionStart
    const end = ta.selectionEnd
    let next: string
    let cursorPos: number

    if (linePrefix) {
      const before = content.slice(0, start)
      const needsNl = before.length > 0 && !before.endsWith('\n')
      const insert = `${needsNl ? '\n' : ''}${prefix}`
      next = before + insert + content.slice(start)
      cursorPos = start + insert.length
    } else {
      const selected = content.slice(start, end)
      next = content.slice(0, start) + prefix + selected + suffix + content.slice(end)
      cursorPos = selected ? start + prefix.length + selected.length + suffix.length : start + prefix.length
    }

    setContent(next)
    save({ content: next })
    window.requestAnimationFrame(() => {
      ta.focus()
      ta.setSelectionRange(cursorPos, cursorPos)
    })
  }

  /** Aplica comando de formatação no editor visual ou no textarea Markdown. */
  function execFormat(cmd: RichFormatCmd) {
    if (!rawMdMode) {
      richRef.current?.exec(cmd)
      return
    }
    if (cmd === 'h1') applyFormat('# ', '', true)
    else if (cmd === 'h2') applyFormat('## ', '', true)
    else if (cmd === 'bold') applyFormat('**', '**', false)
    else if (cmd === 'italic') applyFormat('*', '*', false)
    else if (cmd === 'underline') applyFormat('<u>', '</u>', false)
    else if (cmd === 'code') applyFormat('`', '`', false)
    else if (cmd === 'ul') applyFormat('- ', '', true)
    else if (cmd === 'check') applyFormat('- [ ] ', '', true)
    else if (cmd === 'wikilink') applyFormat('[[', ']]', false)
    else if (cmd === 'clear') {
      const ta = textareaRef.current
      if (!ta) return
      const start = ta.selectionStart
      const end = ta.selectionEnd
      if (start === end) return
      const clean = content
        .slice(start, end)
        .replace(/<\/?u>/gi, '')
        .replace(/\*\*(.+?)\*\*/g, '$1')
        .replace(/\*(.+?)\*/g, '$1')
        .replace(/`(.+?)`/g, '$1')
        .replace(/^#+\s+/gm, '')
      const next = content.slice(0, start) + clean + content.slice(end)
      setContent(next)
      save({ content: next })
    }
  }

  function insertEmojiText(emoji: string) {
    if (!rawMdMode) {
      richRef.current?.insertEmoji(emoji)
      return
    }
    applyFormat(emoji, '', false)
  }

  async function copyMarkdown() {
    if (!current) return
    const md = `# ${title}\n\n${content}`
    try {
      await navigator.clipboard.writeText(md)
      showToastMsg('Markdown copiado!')
    } catch {
      /* fallback */
    }
  }

  function exportMarkdownFile() {
    if (!current) return
    const safeName = (title || 'nota').replace(/[\\/:*?"<>|]+/g, '-').slice(0, 60)
    const blob = new Blob([`# ${title}\n\n${content}`], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${safeName}.md`
    a.style.display = 'none'
    document.body.appendChild(a)
    a.click()
    a.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 5000)
    showToastMsg(`Arquivo "${safeName}.md" baixado!`)
  }

  const checklistItems = content
    .split('\n')
    .map((line, index) => {
      const m = line.match(CHECK_RE)
      if (!m) return null
      return { index, checked: m[2].toLowerCase() === 'x', text: m[4] }
    })
    .filter((x): x is { index: number; checked: boolean; text: string } => x !== null)

  // Backlinks: outras notas que mencionam [[Título desta nota]]
  const backlinks = current?.title.trim()
    ? notes.filter(
        (n) =>
          n.id !== current.id &&
          n.content.toLowerCase().includes(`[[${current.title.trim().toLowerCase()}]]`),
      )
    : []

  const openOrCreateWikiLinkRef = useRef<(title: string) => Promise<void>>(async () => {})

  useEffect(() => {
    openOrCreateWikiLinkRef.current = openOrCreateWikiLink
  })

  // Quando o usuário clica em [[Nome da Nota]] no Diário, abre (ou cria) a nota aqui
  useEffect(() => {
    return onOpenNoteByTitle((targetTitle) => {
      void openOrCreateWikiLinkRef.current(targetTitle)
    })
  }, [])

  const wordCount = content.trim() ? content.trim().split(/\s+/).length : 0
  const doneChecks = checklistItems.filter((c) => c.checked).length
  const sidebarVisible = showSidebarPref

  function toggleSidebar() {
    setConfig({ showSidebar: !showSidebarPref })
  }

  return (
    <div className={`notes ${sidebarVisible ? 'with-sidebar' : ''}`}>
      {/* Barra lateral recolhível de notas */}
      {sidebarVisible && (
        <aside className="notes-list">
          <div className="row tight" style={{ position: 'relative' }}>
            <button type="button" className="primary" style={{ flex: 1 }} onClick={() => void createFromTemplate()}>
              + Nota
            </button>
            <button
              type="button"
              className={`chip ${showTemplates ? 'active' : ''}`}
              title="Criar a partir de template / coleção BuJo"
              onClick={() => setShowTemplates((v) => !v)}
            >
              ▾
            </button>
            {showTemplates && (
              <div className="notes-tpl-menu">
                {TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    className="notes-tpl-item"
                    onClick={() => void createFromTemplate(tpl)}
                  >
                    {tpl.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          <input placeholder="Buscar notas…" value={search} onChange={(e) => setSearch(e.target.value)} />
          <TopicSelect
            allowAll
            value={filter}
            disabled={!!global}
            title={global ? 'Filtro global ativo (barra de cima)' : 'Filtrar esta janela'}
            onChange={(v) => setConfig({ topicId: v })}
          />
          <ul className="plain notes-items">
            {visible.map((n) => {
              const t = n.topicId ? byId.get(n.topicId) : undefined
              const paper = PAPER_COLORS.find((p) => p.id === (n.color ?? ''))
              return (
                <li key={n.id}>
                  <button
                    type="button"
                    className={`note-card-item ${n.id === noteId ? 'active' : ''} ${paper?.light ? 'paper-light' : ''}`}
                    style={
                      paper && paper.id
                        ? { background: paper.bg, borderColor: n.id === noteId ? 'var(--accent)' : paper.border }
                        : undefined
                    }
                    onClick={() => {
                      if (n.id === noteId) {
                        setConfig({ noteId: undefined })
                      } else {
                        setConfig({ noteId: n.id })
                        setPreviewMode(true)
                      }
                      setShowPaperMenu(false)
                    }}
                  >
                    <div className="row between" style={{ gap: 4 }}>
                      <span className="row tight" style={{ minWidth: 0, flex: 1 }}>
                        {n.pinned && <span title="Fixada no topo">📌</span>}
                        {t && <span className="dot" style={{ background: t.color }} />}
                        <strong className="yt-title" style={{ fontSize: 12 }}>
                          {n.title || 'Sem título'}
                        </strong>
                      </span>
                      <small className="muted" style={{ fontSize: 10, flexShrink: 0 }}>
                        {formatShortUpdated(n.updatedAt)}
                      </small>
                    </div>
                    <span className="note-card-snippet">{renderSnippet(n.content)}</span>
                  </button>
                </li>
              )
            })}
            {visible.length === 0 && (
              <li className="muted small" style={{ padding: '8px 4px', textAlign: 'center' }}>
                Nenhuma nota encontrada.
              </li>
            )}
          </ul>
        </aside>
      )}

      {/* Editor / Visualizador Markdown */}
      <section className="notes-editor">
          {current ? (
            <>
              {toast && <div className="journal-toast">{toast}</div>}

              {/* Topo do editor: toggle lista + título + Editar/Ver + Pin + Tópico + Exclusão inline instantânea */}
              <div className="notes-head">
                <button
                  type="button"
                  className={`yt-mini-icon ${sidebarVisible ? 'active' : ''}`}
                  onClick={toggleSidebar}
                  title={sidebarVisible ? 'Recolher lista de notas' : 'Mostrar lista de notas'}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="3" y="3" width="18" height="18" rx="2" />
                    <line x1="9" y1="3" x2="9" y2="21" />
                  </svg>
                </button>

                <input
                  className="title-input"
                  style={{ flex: 1, minWidth: 100 }}
                  value={title}
                  placeholder="Título da nota…"
                  onChange={(e) => {
                    setTitle(e.target.value)
                    save({ title: e.target.value })
                  }}
                />

                <div className="focus-tabs" role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={previewMode}
                    className={`focus-tab ${previewMode ? 'active' : ''}`}
                    onClick={() => setPreviewMode(true)}
                  >
                    Ver
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={!previewMode}
                    className={`focus-tab ${!previewMode ? 'active' : ''}`}
                    onClick={() => setPreviewMode(false)}
                  >
                    Editar
                  </button>
                </div>

                {/* Seletor de cor do papel */}
                <div style={{ position: 'relative' }}>
                  <button
                    type="button"
                    className={`yt-mini-icon ${showPaperMenu ? 'active' : ''}`}
                    title="Cor do papel da nota"
                    onClick={() => setShowPaperMenu((v) => !v)}
                  >
                    <span
                      className="notes-paper-dot"
                      style={{
                        background: current.color || 'var(--surface-3)',
                        borderColor: current.color ? 'rgba(255,255,255,0.45)' : 'var(--border-strong)',
                      }}
                    />
                  </button>
                  {showPaperMenu && (
                    <div className="notes-paper-menu">
                      {PAPER_COLORS.map((p) => (
                        <button
                          key={p.id || 'default'}
                          type="button"
                          className={`notes-paper-swatch ${(current.color ?? '') === p.id ? 'active' : ''}`}
                          style={{ background: p.id || 'var(--surface-2)', borderColor: p.border }}
                          title={p.label}
                          onClick={() => {
                            save({ color: p.id || undefined })
                            setShowPaperMenu(false)
                          }}
                        />
                      ))}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  className={`yt-mini-icon ${current.pinned ? 'active' : ''}`}
                  title={current.pinned ? 'Desafixar do topo' : 'Fixar nota no topo'}
                  onClick={() => save({ pinned: !current.pinned })}
                >
                  📌
                </button>

                <TopicSelect value={current.topicId ?? ''} onChange={(v) => save({ topicId: v || undefined })} />

                {/* Confirmação inline instantânea (sem lag de window.confirm no WebView2) */}
                {confirmDelete ? (
                  <span className="notes-del-confirm">
                    <span className="small">Excluir?</span>
                    <button
                      type="button"
                      className="chip notes-del-yes"
                      onClick={() => void confirmRemoveNote()}
                    >
                      Sim
                    </button>
                    <button
                      type="button"
                      className="chip"
                      onClick={() => setConfirmDelete(false)}
                    >
                      Não
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    className="yt-mini-icon"
                    title="Excluir nota"
                    onClick={() => setConfirmDelete(true)}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="3 6 5 6 21 6" />
                      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                      <path d="M10 11v6M14 11v6M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
                    </svg>
                  </button>
                )}

                <button
                  type="button"
                  className="yt-mini-icon"
                  title="Fechar nota (voltar para a tela principal)"
                  onClick={() => {
                    setConfig({ noteId: undefined })
                    setShowPaperMenu(false)
                  }}
                >
                  <IconClose size={14} />
                </button>
              </div>

              {/* Barra de formatação unificada (compartilhada com o Calendário) */}
              {!previewMode && (
                <RichFormatToolbar
                  active={activeFmt}
                  onExec={execFormat}
                  onInsertEmoji={insertEmojiText}
                  rawMdMode={rawMdMode}
                  onToggleRawMd={() => setRawMdMode((v) => !v)}
                />
              )}

              {/* Checklist clicável com botão → Hoje (no modo Editar) */}
              {!previewMode && checklistItems.length > 0 && (
                <div className="note-checklist">
                  {checklistItems.map((item) => (
                    <div key={item.index} className={`check-row ${item.checked ? 'done' : ''}`}>
                      <label className="row tight" style={{ flex: 1, minWidth: 0, cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={item.checked}
                          onChange={() => toggleChecklistLine(item.index)}
                        />
                        <span className="yt-title">{item.text || '(item sem texto)'}</span>
                      </label>
                      {!item.checked && item.text.trim() && (
                        <span className="row tight">
                          <button
                            type="button"
                            className="chip yt-cat-pill md-send-today"
                            title="Iniciar Foco com este item"
                            onClick={() => focusChecklistItem(item.text)}
                          >
                            ▶
                          </button>
                          <button
                            type="button"
                            className="chip yt-cat-pill md-send-today"
                            title="Enviar tarefa para o Diário de hoje"
                            onClick={() => void sendChecklistToToday(item.text)}
                          >
                            → Hoje
                          </button>
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* Corpo: Visualizar (padrão) ou Editar (textarea) com cor de papel */}
              {(() => {
                const curPaper = PAPER_COLORS.find((p) => p.id === (current.color ?? ''))
                const paperStyle =
                  curPaper && curPaper.id
                    ? { background: curPaper.bg, borderColor: curPaper.border }
                    : undefined
                const lightCls = curPaper?.light ? 'paper-light' : ''

                return previewMode ? (
                  <div className={`notes-preview-scroll ${lightCls}`} style={paperStyle}>
                    {content.trim() ? (
                      renderMarkdown(content, {
                        onToggleCheck: toggleChecklistLine,
                        onSendToToday: (txt) => void sendChecklistToToday(txt),
                        onFocusItem: focusChecklistItem,
                        onOpenWikiLink: (t) => void openOrCreateWikiLink(t),
                        onOpenExternal: (u) => void openExternalUrl(u),
                      })
                    ) : (
                      <p className="muted small journal-empty">Nota vazia. Clique em Editar para começar.</p>
                    )}
                  </div>
                ) : rawMdMode ? (
                  <textarea
                    ref={textareaRef}
                    className={lightCls}
                    value={content}
                    style={paperStyle}
                    placeholder="Escreva em Markdown… (use '- [ ] tarefa' para checklists ou '[[Nome]]' para ligar notas)"
                    onChange={(e) => {
                      setContent(e.target.value)
                      save({ content: e.target.value })
                    }}
                  />
                ) : (
                  <RichNoteEditor
                    ref={richRef}
                    noteId={current.id}
                    markdown={content}
                    className={lightCls}
                    style={paperStyle}
                    placeholder="Comece a escrever… (Ctrl+B negrito, Ctrl+I itálico, ou use os botões acima)"
                    onActiveChange={setActiveFmt}
                    onOpenWikiLink={(t) => void openOrCreateWikiLink(t)}
                    onChange={(nextMd) => {
                      setContent(nextMd)
                      save({ content: nextMd })
                    }}
                  />
                )
              })()}

              {/* Backlinks (outras notas que apontam para esta) */}
              {backlinks.length > 0 && (
                <div className="notes-backlinks">
                  <span className="small muted">Referenciada em:</span>
                  {backlinks.map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      className="chip yt-cat-pill"
                      onClick={() => {
                        setConfig({ noteId: b.id })
                        setPreviewMode(true)
                      }}
                    >
                      {b.title || 'Sem título'}
                    </button>
                  ))}
                </div>
              )}

              {/* Rodapé: contador de palavras, checklist, última edição e copiar/exportar .md */}
              <div className="notes-footer">
                <span className="small muted" style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {wordCount} {wordCount === 1 ? 'palavra' : 'palavras'}
                  {checklistItems.length > 0 && ` · ☑ ${doneChecks}/${checklistItems.length}`}
                  {` · Salvo ${formatShortUpdated(current.updatedAt)}`}
                </span>
                <div className="row tight">
                  <button type="button" className="notes-fmt-btn" onClick={() => void copyMarkdown()} title="Copiar como Markdown">
                    Copiar
                  </button>
                  <button type="button" className="notes-fmt-btn" onClick={exportMarkdownFile} title="Baixar arquivo .md">
                    .md
                  </button>
                </div>
              </div>
            </>
          ) : (
            <div className="notes-empty">
              {!sidebarVisible && (
                <button type="button" className="chip" onClick={toggleSidebar}>
                  Mostrar lista de notas
                </button>
              )}
              <p className="muted small">Selecione uma nota ou crie uma nova.</p>
              <button type="button" className="primary" onClick={() => void createFromTemplate()}>
                + Nova nota
              </button>
            </div>
          )}
        </section>
    </div>
  )
}
