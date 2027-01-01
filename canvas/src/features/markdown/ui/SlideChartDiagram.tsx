import React from 'react'
import { describeSlideChart, parseSlideChart } from 'grph-shared/presentation/slideChart'
import { renderSlideChartSvg } from 'grph-shared/presentation/slideChartSvg'

/** Mermaid cannot stack bars, fill areas, cut rings or plot points, so the shared slide preview draws charts that ask for it. */
export const hasSlideChartStyle = (code: string): boolean => /^\s*%%\s*chart\s*:/im.test(code) && Boolean(parseSlideChart(code)?.style)

export function SlideChartDiagram({ code }: { code: string }) {
  const svg = React.useMemo(() => {
    const chart = parseSlideChart(code)
    return chart ? renderSlideChartSvg(chart, { label: describeSlideChart(chart) }) : ''
  }, [code])
  return <figure className="m-0 w-full" data-kg-slide-chart="true" dangerouslySetInnerHTML={{ __html: svg }} />
}
