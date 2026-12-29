import React from 'react'
import DashboardWidgetBoard from './DashboardWidgetBoard'
import DashboardWidgetFlip, { type DashboardTemplate } from './DashboardWidgetFlip'
import { DashboardCardView, DashboardMetricTile } from './DashboardWidgets'
import { DashboardMarkdown } from './DashboardMarkdown'
import DashboardWidgetDisclosure from './DashboardWidgetDisclosure'
import DashboardWidgetContainer from './DashboardWidgetContainer'
import { savedDashboardBoards, useDashboardWidgets } from './dashboardWidgetConfiguration'
import { dashboardChartSeries, dashboardValueText, dashboardWidgetMarkdown } from './dashboardMarkdownDocument'
import type { DashboardCardKind } from './dashboardModel'

/** Snapshot data feeds the original cards, board, Props, resize and collapse owners. */
export default function DashboardSnapshotView() {
  const { dashboard, document, error, text } = useDashboardWidgets()
  if (!dashboard) return null
  const { boards, containers } = savedDashboardBoards(document)
  const item = (id: string) => {
    const config = document.widgets[id]
    const value = dashboard.values[config.source ?? id], cardId = id.split(':')[1], title = config.title ?? id, tone = config.tone ?? 'slate'
    const kind = (config.kind ?? (['bar', 'line', 'area'].includes(config.template ?? '') ? config.template : 'table')) as DashboardCardKind
    const markdown = dashboardWidgetMarkdown(config, value)
    const body = <DashboardMarkdown text={markdown} label={`${title} Markdown`} />
    const { series, caption } = dashboardChartSeries(value)
    const chart = kind !== 'table' && series.length > 0
    const rows = value?.rows?.length
    // Axis names share the subtitle line so the chart keeps its fixed card height.
    const subtitle = chart ? [caption, config.subtitle].filter(Boolean).join(' · ')
      : config.subtitle || (rows !== undefined ? `${rows} ${rows === 1 ? 'row' : 'rows'}` : '')
    return { id, cardId, content: <DashboardWidgetFlip widgetId={id} template={(config.template ?? 'table') as DashboardTemplate} title={title} defaults={config}>
      {config.template === 'metric'
        ? <DashboardMetricTile metric={{ id: cardId, label: title, value: dashboardValueText(value?.value), detail: config.subtitle || config.footnote || '', tone }} />
        : <DashboardCardView card={{ id: cardId, title, subtitle, footnote: config.footnote, tone, kind, rows: [], series }}>
          {chart ? undefined : config.template === 'disclosure' ? <DashboardWidgetDisclosure id={id} title={title}>{body}</DashboardWidgetDisclosure> : body}
        </DashboardCardView>}
    </DashboardWidgetFlip> }
  }
  return <>
    {error && <p role="alert">{error}</p>}
    {text?.introduction && <DashboardMarkdown text={text.introduction} label="Dashboard introduction" />}
    {boards.map(board => <DashboardWidgetBoard key={board.id} id={board.id} items={board.ids.map(item)} />)}
    {containers.filter(container => container.ids.length).map(({ id, widgetId, config, ids }) => <DashboardWidgetContainer key={widgetId} id={id} widgetId={widgetId} title={config.title ?? widgetId} subtitle={config.subtitle} columns={config.columns ?? 2}
      items={ids.map(item)} />)}
    {text?.notes && <DashboardMarkdown text={text.notes} label="Dashboard notes" />}
  </>
}
