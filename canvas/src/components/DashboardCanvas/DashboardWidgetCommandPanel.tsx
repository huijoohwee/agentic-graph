import React from 'react'
import { PanelTextInput } from '@/lib/ui/panelFormControls'
import { controlDashboardWidget } from './dashboardWidgetTools'
import { DASHBOARD_WIDGET_INVOCATION } from './dashboardWidgetToolContract.mjs'
export default function DashboardWidgetCommandPanel() {
  const [invocation, setInvocation] = React.useState(`${DASHBOARD_WIDGET_INVOCATION} operation=inspect`), [message, setMessage] = React.useState('')
  return <section aria-label="Widget invocation">
    <form className="grid gap-[var(--agentic-menu-gap)]" onSubmit={event => { event.preventDefault(); void controlDashboardWidget({ invocation }).then(result => setMessage(result.operation === 'inspect' ? 'Widget configuration inspected.'
      : result.operation === 'check' ? (result.findings?.length ? result.findings.map(finding => `${finding.id ? `${finding.id}: ` : ''}${finding.message}`).join(' ') : 'No widget problems found.')
      : 'Widget command completed.')).catch(error => setMessage(error.message)) }}>
      <label className="grid">Widget command<PanelTextInput aria-label="Widget command" className="w-full font-mono" value={invocation} onChange={event => setInvocation(event.target.value)} /></label>
      <button type="submit" className="App-toolbar__btn">Invoke widget</button>
      <p>WebMCP / MCP: <code>agentic-graph.control_local_widget</code></p>
      <p>Review: <code>operation=check</code> lists untitled, empty or unlabeled widgets.</p>
      <p>Collapse example: <code>operation=collapse id=mission:index-economics</code>. Use <code>operation=expand</code> to reopen.</p>
      <p>Storyboard: <code>operation=create id=graph:my-card</code> creates Widget Card Type 0 once.</p>
    </form>
    {message && <p role="status">{message}</p>}
  </section>
}
