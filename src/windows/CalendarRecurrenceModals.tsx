import { useState } from 'react'
import { createPortal } from 'react-dom'
import { parseISODate } from '../lib/date'
import {
  addMonthsSafe,
  WEEKDAY_LETTERS,
  type RecurrenceEndKind,
  type RecurrenceFreq,
  type RecurrenceRule,
} from '../lib/recurrence'

export type SeriesScope = 'single' | 'following' | 'all'

/** Modal "Recorrência personalizada" (padrão Google Calendar). */
export function CustomRecurrenceModal({
  startDate,
  initialRule,
  onCancel,
  onSave,
}: {
  startDate: string
  initialRule: RecurrenceRule | null
  onCancel: () => void
  onSave: (rule: RecurrenceRule) => void
}) {
  const defaultDow = parseISODate(startDate).getDay()
  const [interval, setInterval] = useState(initialRule?.interval ?? 1)
  const [freq, setFreq] = useState<RecurrenceFreq>(initialRule?.freq ?? 'weekly')
  const [weekdays, setWeekdays] = useState<number[]>(
    initialRule?.byWeekdays && initialRule.byWeekdays.length > 0 ? initialRule.byWeekdays : [defaultDow],
  )
  const [endKind, setEndKind] = useState<RecurrenceEndKind>(initialRule?.endKind ?? 'never')
  const [until, setUntil] = useState<string>(initialRule?.until || addMonthsSafe(startDate, 3))
  const [count, setCount] = useState<number>(initialRule?.count ?? 13)

  function toggleWeekday(dow: number) {
    setWeekdays((prev) => {
      if (prev.includes(dow)) {
        return prev.length > 1 ? prev.filter((d) => d !== dow) : prev
      }
      return [...prev, dow].sort((a, b) => a - b)
    })
  }

  function submit(e: React.FormEvent) {
    e.preventDefault()
    e.stopPropagation()
    onSave({
      freq,
      interval: Math.max(1, Math.min(99, Math.round(interval || 1))),
      byWeekdays: freq === 'weekly' ? weekdays : undefined,
      endKind,
      until: endKind === 'until' ? until : undefined,
      count: endKind === 'count' ? Math.max(1, Math.min(200, Math.round(count || 1))) : undefined,
    })
  }

  return createPortal(
    <div
      className="cal-modal-backdrop"
      style={{ zIndex: 9998 }}
      onClick={onCancel}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          onCancel()
        }
      }}
    >
      <form className="cal-rec-modal" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <h3 className="cal-rec-title">Recorrência personalizada</h3>

        <div className="cal-rec-row">
          <span className="small muted">Repetir a cada:</span>
          <input
            type="number"
            min={1}
            max={99}
            className="cal-rec-num"
            value={interval}
            onChange={(e) => setInterval(Math.max(1, Number(e.target.value) || 1))}
          />
          <select value={freq} onChange={(e) => setFreq(e.target.value as RecurrenceFreq)}>
            <option value="daily">{interval === 1 ? 'dia' : 'dias'}</option>
            <option value="weekly">{interval === 1 ? 'semana' : 'semanas'}</option>
            <option value="monthly">{interval === 1 ? 'mês' : 'meses'}</option>
            <option value="yearly">{interval === 1 ? 'ano' : 'anos'}</option>
          </select>
        </div>

        {freq === 'weekly' && (
          <div className="cal-rec-sec">
            <span className="small muted">Repetir:</span>
            <div className="cal-rec-days">
              {WEEKDAY_LETTERS.map((d) => {
                const active = weekdays.includes(d.dow)
                return (
                  <button
                    key={d.dow}
                    type="button"
                    className={`cal-rec-day ${active ? 'active' : ''}`}
                    title={d.label}
                    aria-pressed={active}
                    onClick={() => toggleWeekday(d.dow)}
                  >
                    {d.letter}
                  </button>
                )
              })}
            </div>
          </div>
        )}

        <div className="cal-rec-sec">
          <span className="small muted">Termina em</span>
          <label className="cal-rec-radio">
            <input type="radio" name="rec-end" checked={endKind === 'never'} onChange={() => setEndKind('never')} />
            <span>Nunca</span>
          </label>
          <label className="cal-rec-radio">
            <input type="radio" name="rec-end" checked={endKind === 'until'} onChange={() => setEndKind('until')} />
            <span style={{ minWidth: 34 }}>Em</span>
            <input
              type="date"
              min={startDate}
              disabled={endKind !== 'until'}
              value={until}
              onChange={(e) => setUntil(e.target.value)}
            />
          </label>
          <label className="cal-rec-radio">
            <input type="radio" name="rec-end" checked={endKind === 'count'} onChange={() => setEndKind('count')} />
            <span style={{ minWidth: 34 }}>Após</span>
            <input
              type="number"
              min={1}
              max={200}
              className="cal-rec-num"
              disabled={endKind !== 'count'}
              value={count}
              onChange={(e) => setCount(Math.max(1, Number(e.target.value) || 1))}
            />
            <span className="small muted">ocorrências</span>
          </label>
        </div>

        <div className="row" style={{ justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
          <button type="button" className="ghost" onClick={onCancel}>
            Cancelar
          </button>
          <button type="submit" className="primary">
            Concluir
          </button>
        </div>
      </form>
    </div>,
    document.body,
  )
}

/** Modal "Editar / Excluir evento recorrente" (padrão Google Calendar). */
export function RecurrenceScopeModal({
  mode,
  title,
  onCancel,
  onConfirm,
}: {
  mode: 'edit' | 'delete'
  title?: string
  onCancel: () => void
  onConfirm: (scope: SeriesScope) => void
}) {
  const [scope, setScope] = useState<SeriesScope>('single')

  function submit(e: React.FormEvent) {
    e.preventDefault()
    e.stopPropagation()
    onConfirm(scope)
  }

  return createPortal(
    <div
      className="cal-modal-backdrop"
      style={{ zIndex: 9999 }}
      onClick={onCancel}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          onCancel()
        }
      }}
    >
      <form className="cal-rec-modal" style={{ width: 'min(330px, 100%)' }} onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <h3 className="cal-rec-title">
          {mode === 'delete' ? 'Excluir evento recorrente' : 'Editar evento recorrente'}
        </h3>
        {title && (
          <div className="small muted" style={{ marginTop: -4 }}>
            {title}
          </div>
        )}
        <div className="cal-rec-sec" style={{ gap: 8 }}>
          <label className="cal-rec-radio">
            <input type="radio" name="rec-scope" checked={scope === 'single'} onChange={() => setScope('single')} />
            <span>Este evento</span>
          </label>
          <label className="cal-rec-radio">
            <input
              type="radio"
              name="rec-scope"
              checked={scope === 'following'}
              onChange={() => setScope('following')}
            />
            <span>Este e os eventos seguintes</span>
          </label>
          <label className="cal-rec-radio">
            <input type="radio" name="rec-scope" checked={scope === 'all'} onChange={() => setScope('all')} />
            <span>Todos os eventos</span>
          </label>
        </div>
        <div className="row" style={{ justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
          <button type="button" className="ghost" onClick={onCancel}>
            Cancelar
          </button>
          <button
            type="submit"
            className="primary"
            style={mode === 'delete' ? { background: 'var(--err)' } : undefined}
          >
            {mode === 'delete' ? 'Excluir' : 'OK'}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  )
}
