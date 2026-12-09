import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { db, type DailyMood, type FocusRating } from '../db/db'
import { isHabitDayDone, roundQty, streak } from '../lib/actions'
import { addDays, dateShort, formatMinutes, lastNDays, parseISODate, useToday } from '../lib/date'
import { CHART, NEUTRAL } from '../lib/palette'
import { inTopic, useTopicFilter } from '../topics/context'
import type { WindowProps } from './types'

type StatsTab = 'general' | 'focus' | 'habits'

const RANGES = [7, 30, 90]
const DOW_LABELS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']

const RATING_META: { id: FocusRating; emoji: string; label: string; color: string }[] = [
  { id: 'focused', emoji: '🎯', label: 'Focado', color: '#22c55e' },
  { id: 'ok', emoji: '😐', label: 'Médio', color: '#fab219' },
  { id: 'distracted', emoji: '😵', label: 'Distraído', color: '#ef4444' },
]

const MOOD_META: { id: DailyMood; emoji: string; label: string; color: string }[] = [
  { id: 'great', emoji: '😄', label: 'Ótimo', color: '#22c55e' },
  { id: 'good', emoji: '🙂', label: 'Bem', color: '#3987e5' },
  { id: 'ok', emoji: '😐', label: 'Neutro', color: '#fab219' },
  { id: 'low', emoji: '😫', label: 'Cansado', color: '#ef4444' },
]

interface Insight {
  kind: 'good' | 'warn' | 'info'
  text: string
}

export default function StatsWindow({ win, setConfig }: WindowProps) {
  const today = useToday()
  const range = (win.config?.range as number) ?? 30
  const [tab, setTab] = useState<StatsTab>('general')
  const filter = useTopicFilter().topicId

  const data = useLiveQuery(async () => {
    const days = lastNDays(range, today)
    const from = days[0]
    const prevFrom = addDays(from, -range)
    const [topics, allHabits, allLogs, allBullets, allSessions, allReflections] = await Promise.all([
      db.topics.toArray(),
      db.habits.toArray(),
      db.habitLogs.toArray(),
      db.bullets.where('date').aboveOrEqual(from).toArray(),
      db.focusSessions.where('date').aboveOrEqual(prevFrom).toArray(),
      db.dailyReflections.where('id').aboveOrEqual(from).toArray(),
    ])

    const habits = allHabits.filter((h) => inTopic(h.topicId, filter))
    const habitById = new Map(habits.map((h) => [h.id, h]))
    const habitIds = new Set(habits.map((h) => h.id))
    const filteredAllLogs = allLogs.filter((l) => habitIds.has(l.habitId))
    const rangeLogs = filteredAllLogs.filter((l) => l.date >= from)
    const bullets = allBullets.filter((b) => inTopic(b.topicId, filter) && !b.date.startsWith('month:'))
    const sessions = allSessions.filter((s) => inTopic(s.topicId, filter))

    const cur = sessions.filter((s) => s.date >= from)
    const prev = sessions.filter((s) => s.date < from)
    const focusTotal = cur.reduce((a, s) => a + s.durationSec, 0)
    const focusPrev = prev.reduce((a, s) => a + s.durationSec, 0)

    // Foco por dia + Mapa de calor combinado (foco + hábitos concluídos + tarefas concluídas)
    const focusByDay = new Map<string, number>()
    for (const s of cur) focusByDay.set(s.date, (focusByDay.get(s.date) ?? 0) + s.durationSec)

    const doneHabitsByDay = new Map<string, number>()
    for (const l of rangeLogs) {
      const h = habitById.get(l.habitId)
      if (!h) continue
      const goal = Math.max(0.01, roundQty(h.dailyGoal ?? 1))
      const val = roundQty(l.value ?? goal)
      if (isHabitDayDone(h, val)) {
        doneHabitsByDay.set(l.date, (doneHabitsByDay.get(l.date) ?? 0) + 1)
      }
    }

    const doneTasksByDay = new Map<string, number>()
    for (const b of bullets) {
      if (b.type === 'task' && b.status === 'done') {
        doneTasksByDay.set(b.date, (doneTasksByDay.get(b.date) ?? 0) + 1)
      }
    }

    const perDay = days.map((d) => {
      const min = Math.round((focusByDay.get(d) ?? 0) / 60)
      const hDone = doneHabitsByDay.get(d) ?? 0
      const tDone = doneTasksByDay.get(d) ?? 0
      const score = (min > 0 ? Math.min(3, Math.ceil(min / 30)) : 0) + hDone + tDone
      const level = score === 0 ? 0 : score <= 1 ? 1 : score <= 3 ? 2 : score <= 6 ? 3 : 4
      return { date: d, label: dateShort(d), min, hDone, tDone, level }
    })

    // Foco por tópico
    const topicRows = [...topics, { id: '', name: 'Sem tópico', color: NEUTRAL, createdAt: 0 }]
      .map((t) => ({
        ...t,
        sec: cur.filter((s) => (s.topicId ?? '') === t.id).reduce((a, s) => a + s.durationSec, 0),
      }))
      .filter((t) => t.sec > 0)
      .sort((a, b) => b.sec - a.sec)

    // Qualidade do foco (avaliações 🎯 / 😐 / 😵)
    const ratedSessions = cur.filter((s) => s.rating)
    const ratingCounts = RATING_META.map((r) => ({
      ...r,
      count: ratedSessions.filter((s) => s.rating === r.id).length,
    }))

    // Melhor período do dia (Manhã / Tarde / Noite / Madrugada)
    const periods = [
      { id: 'morning', label: 'Manhã (05–12h)', sec: 0 },
      { id: 'afternoon', label: 'Tarde (12–18h)', sec: 0 },
      { id: 'evening', label: 'Noite (18–24h)', sec: 0 },
      { id: 'late', label: 'Madrugada (00–05h)', sec: 0 },
    ]
    for (const s of cur) {
      const h = new Date(s.startedAt).getHours()
      if (h >= 5 && h < 12) periods[0].sec += s.durationSec
      else if (h >= 12 && h < 18) periods[1].sec += s.durationSec
      else if (h >= 18) periods[2].sec += s.durationSec
      else periods[3].sec += s.durationSec
    }

    // Produtividade por dia da semana (Dom → Sáb)
    const dowTotals = Array.from({ length: 7 }, (_, i) => ({ dow: i, label: DOW_LABELS[i], min: 0, tasks: 0 }))
    for (const s of cur) {
      const dow = parseISODate(s.date).getDay()
      dowTotals[dow].min += Math.round(s.durationSec / 60)
    }
    for (const b of bullets) {
      if (b.type === 'task' && b.status === 'done') {
        dowTotals[parseISODate(b.date).getDay()].tasks++
      }
    }

    // Hábitos com cálculo real (isHabitDayDone + startDate + streak)
    const activeHabits = habits.filter((h) => !h.archived)
    const habitRows = activeHabits
      .map((h) => {
        const created = new Date(h.createdAt)
        const fallbackIso = `${created.getFullYear()}-${String(created.getMonth() + 1).padStart(2, '0')}-${String(created.getDate()).padStart(2, '0')}`
        const startIso = h.startDate || fallbackIso
        const activeDays = days.filter((d) => d >= startIso).length
        const goal = Math.max(0.01, roundQty(h.dailyGoal ?? 1))

        const allDoneDates = new Set<string>()
        let rangeDone = 0
        for (const l of filteredAllLogs) {
          if (l.habitId !== h.id) continue
          const val = roundQty(l.value ?? goal)
          if (isHabitDayDone(h, val)) {
            allDoneDates.add(l.date)
            if (l.date >= from) rangeDone++
          }
        }
        const expected = Math.max(1, Math.round((h.targetPerWeek * Math.max(1, activeDays)) / 7))
        return {
          ...h,
          done: rangeDone,
          expected,
          pct: Math.min(1, rangeDone / expected),
          curStreak: streak(allDoneDates),
        }
      })
      .sort((a, b) => b.pct - a.pct)

    const avgHabitPct =
      habitRows.length > 0 ? Math.round((habitRows.reduce((a, h) => a + h.pct, 0) / habitRows.length) * 100) : null

    // Humor do Diário + correlação com foco
    const moodRows = MOOD_META.map((m) => {
      const matched = allReflections.filter((r) => r.mood === m.id)
      const totalMin = matched.reduce((a, r) => a + Math.round((focusByDay.get(r.id) ?? 0) / 60), 0)
      return {
        ...m,
        count: matched.length,
        avgFocusMin: matched.length > 0 ? Math.round(totalMin / matched.length) : 0,
      }
    })
    const totalMoodDays = moodRows.reduce((a, m) => a + m.count, 0)

    const tasks = bullets.filter((b) => b.type === 'task')
    const t = {
      done: tasks.filter((b) => b.status === 'done').length,
      open: tasks.filter((b) => b.status === 'open').length,
      migrated: tasks.filter((b) => b.status === 'migrated').length,
      cancelled: tasks.filter((b) => b.status === 'cancelled').length,
    }

    // Análises automáticas enriquecidas
    const insights: Insight[] = []
    if (focusPrev > 0) {
      const delta = (focusTotal - focusPrev) / focusPrev
      insights.push({
        kind: delta >= 0 ? 'good' : 'warn',
        text: `Foco ${delta >= 0 ? 'subiu' : 'caiu'} ${Math.abs(Math.round(delta * 100))}% em relação aos ${range} dias anteriores.`,
      })
    }
    const activeFocusDays = perDay.filter((d) => d.min > 0).length
    if (focusTotal > 0) {
      insights.push({
        kind: 'info',
        text: `Você focou em ${activeFocusDays} de ${range} dias (média de ${formatMinutes(focusTotal / Math.max(1, activeFocusDays))} por dia ativo).`,
      })
    }
    const bestPeriod = [...periods].sort((a, b) => b.sec - a.sec)[0]
    if (bestPeriod && bestPeriod.sec > 0) {
      insights.push({
        kind: 'info',
        text: `Seu turno mais produtivo foi ${bestPeriod.label} (${formatMinutes(bestPeriod.sec)}).`,
      })
    }
    const bestDow = [...dowTotals].sort((a, b) => b.min - a.min)[0]
    if (bestDow && bestDow.min > 0) {
      insights.push({
        kind: 'good',
        text: `${bestDow.label} foi seu dia mais forte de foco (${bestDow.min} min acumulados).`,
      })
    }
    if (ratedSessions.length >= 3) {
      const focusedCount = ratingCounts[0].count
      const focusedPct = Math.round((focusedCount / ratedSessions.length) * 100)
      insights.push({
        kind: focusedPct >= 65 ? 'good' : 'warn',
        text: `${focusedPct}% das suas sessões avaliadas foram marcadas como 🎯 Focado (${focusedCount}/${ratedSessions.length}).`,
      })
    }
    const greatMood = moodRows[0]
    if (greatMood.count >= 2 && greatMood.avgFocusMin > 0) {
      insights.push({
        kind: 'good',
        text: `Nos dias em que você marcou 😄 Ótimo, focou em média ${greatMood.avgFocusMin} min.`,
      })
    }
    const bestHabit = habitRows[0]
    const worstHabit = habitRows[habitRows.length - 1]
    if (bestHabit && bestHabit.pct >= 0.8) {
      insights.push({
        kind: 'good',
        text: `"${bestHabit.name}" está super consistente (${Math.round(bestHabit.pct * 100)}% da meta).`,
      })
    }
    if (worstHabit && worstHabit !== bestHabit && worstHabit.pct < 0.5) {
      insights.push({
        kind: 'warn',
        text: `"${worstHabit.name}" está abaixo da meta (${Math.round(worstHabit.pct * 100)}%). Tente reduzir a meta ou fixar um horário.`,
      })
    }
    const closed = t.done + t.cancelled + t.migrated
    if (closed > 0 && t.migrated / Math.max(1, tasks.length) > 0.3) {
      insights.push({
        kind: 'warn',
        text: `${t.migrated} tarefas foram migradas. Tente planejar menos itens por dia.`,
      })
    }

    return {
      perDay,
      focusTotal,
      focusPrev,
      topicRows,
      habitRows,
      avgHabitPct,
      ratingCounts,
      ratedTotal: ratedSessions.length,
      periods,
      dowTotals,
      moodRows,
      totalMoodDays,
      tasks: t,
      taskTotal: tasks.length,
      insights,
    }
  }, [range, filter, today])

  if (!data) return null
  const maxTopic = data.topicRows[0]?.sec ?? 1
  const maxPeriod = Math.max(1, ...data.periods.map((p) => p.sec))
  const delta = data.focusPrev > 0 ? (data.focusTotal - data.focusPrev) / data.focusPrev : null

  return (
    <div className="stack stats">
      {/* Cabeçalho com abas limpas + seletor de período */}
      <div className="row between" style={{ flexWrap: 'wrap', gap: 6 }}>
        <div className="focus-tabs" role="tablist">
          {(
            [
              { id: 'general', label: 'Geral' },
              { id: 'focus', label: 'Foco' },
              { id: 'habits', label: 'Hábitos & Humor' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              className={`focus-tab ${tab === t.id ? 'active' : ''}`}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="row tight">
          {RANGES.map((r) => (
            <button
              key={r}
              type="button"
              className={`chip yt-cat-pill ${r === range ? 'active' : ''}`}
              onClick={() => setConfig({ range: r })}
            >
              {r}d
            </button>
          ))}
        </div>
      </div>

      {/* ABA 1: GERAL */}
      {tab === 'general' && (
        <>
          <div className="tiles">
            <div className="tile">
              <div className="tile-value">{formatMinutes(data.focusTotal)}</div>
              <div className="tile-label">
                foco total
                {delta !== null && (
                  <span className={delta >= 0 ? 'delta up' : 'delta down'}>
                    {' '}
                    {delta >= 0 ? '▲' : '▼'} {Math.abs(Math.round(delta * 100))}%
                  </span>
                )}
              </div>
            </div>
            <div className="tile">
              <div className="tile-value">
                {data.tasks.done}/{data.taskTotal}
              </div>
              <div className="tile-label">tarefas feitas</div>
            </div>
            <div className="tile">
              <div className="tile-value">{data.avgHabitPct !== null ? `${data.avgHabitPct}%` : '—'}</div>
              <div className="tile-label">média hábitos</div>
            </div>
            <div className="tile">
              <div className="tile-value">{data.tasks.migrated}</div>
              <div className="tile-label">migradas</div>
            </div>
          </div>

          {/* Mapa de calor de consistência (GitHub / TickTick style) */}
          <section>
            <div className="row between" style={{ marginBottom: 4 }}>
              <h4 style={{ margin: 0 }}>Mapa de consistência ({range} dias)</h4>
              <span className="stats-heat-legend">
                <span className="small muted">Menos</span>
                {[0, 1, 2, 3, 4].map((lv) => (
                  <span key={lv} className={`stats-heat-cell lv-${lv}`} />
                ))}
                <span className="small muted">Mais</span>
              </span>
            </div>
            <div className="stats-heatmap">
              {data.perDay.map((d) => (
                <div
                  key={d.date}
                  className={`stats-heat-cell lv-${d.level}`}
                  title={`${d.label}: ${d.min}m foco · ${d.hDone} hábito(s) · ${d.tDone} tarefa(s)`}
                />
              ))}
            </div>
          </section>

          {/* Minutos de foco por dia */}
          <section>
            <h4>Minutos de foco por dia</h4>
            <div className="chart">
              <ResponsiveContainer width="100%" height={170}>
                <BarChart data={data.perDay} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
                  <CartesianGrid vertical={false} stroke={CHART.grid} />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: CHART.muted, fontSize: 11 }}
                    axisLine={{ stroke: CHART.baseline }}
                    tickLine={false}
                    interval="preserveStartEnd"
                    minTickGap={16}
                  />
                  <YAxis tick={{ fill: CHART.muted, fontSize: 11 }} axisLine={false} tickLine={false} allowDecimals={false} />
                  <Tooltip
                    cursor={{ fill: 'rgba(255,255,255,0.05)' }}
                    contentStyle={{ background: '#242423', border: '1px solid rgba(255,255,255,0.1)', borderRadius: 8 }}
                    labelStyle={{ color: CHART.textSecondary }}
                    itemStyle={{ color: CHART.text }}
                    formatter={(v) => [`${v} min`, 'Foco']}
                  />
                  <Bar dataKey="min" fill={CHART.series} radius={[4, 4, 0, 0]} maxBarSize={26} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>

          {/* Insights automáticos */}
          <section>
            <h4>O que está bom · o que melhorar</h4>
            {data.insights.length === 0 ? (
              <p className="muted small">Registre foco, hábitos e tarefas por alguns dias para ver análises aqui.</p>
            ) : (
              <ul className="plain insights">
                {data.insights.map((i, n) => (
                  <li key={n} className={i.kind}>
                    <span className="ins-icon">{i.kind === 'good' ? '✓' : i.kind === 'warn' ? '⚠' : 'ℹ'}</span>
                    {i.text}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}

      {/* ABA 2: FOCO */}
      {tab === 'focus' && (
        <>
          {/* Qualidade do Foco (avaliações pós-sessão) */}
          <section>
            <h4>Qualidade do foco ({data.ratedTotal} sessões avaliadas)</h4>
            {data.ratedTotal > 0 ? (
              <div className="stack" style={{ gap: 6 }}>
                <div className="stats-seg-bar">
                  {data.ratingCounts.map((r) =>
                    r.count > 0 ? (
                      <div
                        key={r.id}
                        style={{ width: `${(r.count / data.ratedTotal) * 100}%`, background: r.color }}
                        title={`${r.label}: ${r.count}`}
                      />
                    ) : null,
                  )}
                </div>
                <div className="row between small" style={{ flexWrap: 'wrap', gap: 6 }}>
                  {data.ratingCounts.map((r) => (
                    <span key={r.id}>
                      {r.emoji} <strong>{Math.round((r.count / data.ratedTotal) * 100)}%</strong>{' '}
                      <span className="muted">
                        {r.label} ({r.count})
                      </span>
                    </span>
                  ))}
                </div>
              </div>
            ) : (
              <p className="muted small">
                Ao finalizar um Pomodoro, use o check-in (🎯 / 😐 / 😵) para acompanhar a qualidade do seu foco aqui.
              </p>
            )}
          </section>

          {/* Produtividade por dia da semana */}
          <section>
            <h4>Foco por dia da semana</h4>
            <div className="chart">
              <ResponsiveContainer width="100%" height={155}>
                <BarChart data={data.dowTotals} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
                  <CartesianGrid vertical={false} stroke={CHART.grid} />
                  <XAxis dataKey="label" tick={{ fill: CHART.muted, fontSize: 11 }} axisLine={{ stroke: CHART.baseline }} tickLine={false} />
                  <YAxis tick={{ fill: CHART.muted, fontSize: 11 }} axisLine={false} tickLine={false} allowDecimals={false} />
                  <Tooltip
                    cursor={{ fill: 'rgba(255,255,255,0.05)' }}
                    contentStyle={{ background: '#242423', border: '1px solid rgba(255,255,255,0.1)', borderRadius: 8 }}
                    formatter={(v) => [`${v} min`, 'Foco']}
                  />
                  <Bar dataKey="min" fill={CHART.series} radius={[4, 4, 0, 0]} maxBarSize={30} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>

          {/* Melhor período do dia */}
          <section>
            <h4>Turno mais produtivo</h4>
            {data.periods.map((p) => (
              <div key={p.id} className="meter-row">
                <span className="meter-label">{p.label}</span>
                <span className="meter">
                  <span style={{ width: `${(p.sec / maxPeriod) * 100}%`, background: CHART.series }} />
                </span>
                <span className="num">{formatMinutes(p.sec)}</span>
              </div>
            ))}
          </section>

          {/* Foco por tópico */}
          {data.topicRows.length > 0 && !filter && (
            <section>
              <h4>Foco por tópico</h4>
              {data.topicRows.map((t) => (
                <div key={t.id} className="meter-row" title={`${t.name}: ${formatMinutes(t.sec)}`}>
                  <span className="meter-label">
                    <span className="dot" style={{ background: t.color }} />
                    {t.name}
                  </span>
                  <span className="meter">
                    <span style={{ width: `${(t.sec / maxTopic) * 100}%`, background: t.color }} />
                  </span>
                  <span className="num">{formatMinutes(t.sec)}</span>
                </div>
              ))}
            </section>
          )}
        </>
      )}

      {/* ABA 3: HÁBITOS & HUMOR */}
      {tab === 'habits' && (
        <>
          <section>
            <h4>Hábitos: % da meta e sequência</h4>
            {data.habitRows.length > 0 ? (
              data.habitRows.map((h) => (
                <div key={h.id} className="meter-row" title={`${h.done} de ${h.expected} esperados · sequência atual: ${h.curStreak}d`}>
                  <span className="meter-label">
                    <span className="dot" style={{ background: h.color }} />
                    {h.name}
                  </span>
                  <span className="meter">
                    <span style={{ width: `${h.pct * 100}%`, background: h.color || CHART.series }} />
                  </span>
                  <span className="num">
                    {h.curStreak > 0 ? `🔥${h.curStreak}d · ` : ''}
                    {Math.round(h.pct * 100)}%
                  </span>
                </div>
              ))
            ) : (
              <p className="muted small">Nenhum hábito ativo neste filtro.</p>
            )}
          </section>

          <section>
            <h4>Humor do Diário ({data.totalMoodDays} dias registrados)</h4>
            {data.totalMoodDays > 0 ? (
              data.moodRows.map((m) => (
                <div key={m.id} className="meter-row" title={`${m.label}: ${m.count} dia(s) · média ${m.avgFocusMin}m de foco`}>
                  <span className="meter-label">
                    {m.emoji} {m.label}
                  </span>
                  <span className="meter">
                    <span
                      style={{
                        width: `${(m.count / Math.max(1, data.totalMoodDays)) * 100}%`,
                        background: m.color,
                      }}
                    />
                  </span>
                  <span className="num">
                    {m.count}d {m.avgFocusMin > 0 ? `· ${m.avgFocusMin}m` : ''}
                  </span>
                </div>
              ))
            ) : (
              <p className="muted small">
                Registre seu humor em <strong>• Diário → ☀ Reflexão</strong> para ver a evolução e correlação com foco.
              </p>
            )}
          </section>

          <section>
            <h4>Resumo de tarefas ({range} dias)</h4>
            <div className="tiles">
              <div className="tile">
                <div className="tile-value">{data.tasks.done}</div>
                <div className="tile-label">concluídas</div>
              </div>
              <div className="tile">
                <div className="tile-value">{data.tasks.open}</div>
                <div className="tile-label">abertas</div>
              </div>
              <div className="tile">
                <div className="tile-value">{data.tasks.migrated}</div>
                <div className="tile-label">migradas</div>
              </div>
              <div className="tile">
                <div className="tile-value">{data.tasks.cancelled}</div>
                <div className="tile-label">canceladas</div>
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  )
}
