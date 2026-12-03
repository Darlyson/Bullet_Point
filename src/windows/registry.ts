import { lazy, type ComponentType } from 'react'
import type { WindowKind } from '../db/db'
import type { WindowProps } from './types'
import TodayWindow from './TodayWindow'
import CalendarWindow from './CalendarWindow'
import HabitsWindow from './HabitsWindow'
import JournalWindow from './JournalWindow'
import NotesWindow from './NotesWindow'
import FocusWindow from './FocusWindow'
import YouTubeWindow from './YouTubeWindow'
import TopicsWindow from './TopicsWindow'

const StatsWindow = lazy(() => import('./StatsWindow'))

export interface WindowType {
  title: string
  icon: string
  description: string
  component: ComponentType<WindowProps>
  /** Tamanho padrão em células da grade (24 colunas) */
  size: { w: number; h: number; minW: number; minH: number }
  /** Só pode existir uma por espaço de trabalho? */
  single?: boolean
}

/** Para criar um novo tipo de janela: crie o componente e registre aqui. */
export const WINDOW_TYPES: Record<WindowKind, WindowType> = {
  today: { title: 'Hoje', icon: '☀', description: 'Resumo interativo do dia', component: TodayWindow, size: { w: 6, h: 13, minW: 4, minH: 5 } },
  calendar: { title: 'Calendário', icon: '📅', description: 'Visão mensal de eventos e tarefas', component: CalendarWindow, size: { w: 10, h: 15, minW: 7, minH: 10 } },
  habits: { title: 'Hábitos', icon: '✔', description: 'Registro semanal de hábitos', component: HabitsWindow, size: { w: 10, h: 18, minW: 7, minH: 9 } },
  journal: { title: 'Diário', icon: '•', description: 'Caderno bullet journal', component: JournalWindow, size: { w: 7, h: 15, minW: 5, minH: 6 } },
  notes: { title: 'Notas', icon: '✎', description: 'Anotações e checklists', component: NotesWindow, size: { w: 7, h: 15, minW: 6, minH: 6 } },
  focus: { title: 'Foco', icon: '⏱', description: 'Cronômetro / pomodoro / pausa', component: FocusWindow, size: { w: 7, h: 13, minW: 5, minH: 6 }, single: true },
  youtube: { title: 'YouTube', icon: '▶', description: 'Player com memória de músicas', component: YouTubeWindow, size: { w: 11, h: 13, minW: 5, minH: 6 } },
  stats: { title: 'Gráficos', icon: '📊', description: 'Gráficos e análises', component: StatsWindow, size: { w: 14, h: 28, minW: 7, minH: 10 } },
  topics: { title: 'Tópicos', icon: '◆', description: 'Tags e tópicos que ligam tudo', component: TopicsWindow, size: { w: 10, h: 6, minW: 5, minH: 4 } },
}
