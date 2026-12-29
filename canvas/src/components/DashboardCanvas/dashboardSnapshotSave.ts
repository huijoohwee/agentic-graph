import { getWorkspaceFs } from '@/features/workspace-fs/workspaceFs'
import { ensureWorkspaceFolderTreeIfMissing } from '@/features/workspace-fs/ensureFolderTreeIfMissing'
import { upsertWorkspaceTextDocument } from '@/features/workspace-fs/upsertWorkspaceTextDocument'
import { setWorkspaceEntrySource } from '@/features/workspace-fs/sourceIndex'
import { upsertWorkspaceMarkdownSourceFile } from '@/features/source-files/upsertWorkspaceMarkdownSourceFile'
import { applyWorkspaceImportToCanvas } from '@/features/workspace-fs/applyWorkspaceImportToCanvas'
import type { DashboardFilePaths } from '@/features/agent-ready/agentMissionDashboardSnapshot'
import { projectDashboardMarkdown, readDashboardSnapshot, validateDashboardEvent } from './dashboardMarkdownDocument'
import { readDashboardTemplate } from './dashboardTemplateSource'
import { checkDashboardWidgets } from './dashboardWidgetContract.mjs'
import type { DashboardWidgetDocument } from './dashboardWidgetConfiguration'

const ROOT = '/docs/dashboards'

/** One save path for the Markdown dashboard form and the widget command. Each save creates new files. */
export async function saveDashboardSnapshot(templatePath: string, input: unknown, options: { settings?: DashboardWidgetDocument; signal?: AbortSignal } = {}) {
  const event = validateDashboardEvent(input)
  const fs = await getWorkspaceFs(), template = await readDashboardTemplate(fs, templatePath)
  const stem = `dashboard-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`
  const files: DashboardFilePaths = { input: `${ROOT}/${stem}.input.json`, template: templatePath, output: `${ROOT}/${stem}.md` }
  const markdown = projectDashboardMarkdown(template, event, options.settings, files)
  options.signal?.throwIfAborted()
  await ensureWorkspaceFolderTreeIfMissing({ fs, folderPath: ROOT })
  await upsertWorkspaceTextDocument({ fs, parentPath: ROOT, name: `${stem}.input.json`, text: JSON.stringify({ ...event, dashboard_output: files.output }, null, 2) + '\n' })
  setWorkspaceEntrySource(files.input, { kind: 'local', originalName: null }, { persist: 'sync' })
  await upsertWorkspaceMarkdownSourceFile({ fs, parentPath: ROOT, name: `${stem}.md`, text: markdown,
    source: { kind: 'local', originalName: null }, sourcePersistence: 'sync' })
  await applyWorkspaceImportToCanvas({ fs, createdPaths: Object.values(files), opts: { applyToGraph: false, skipComposedGraphApply: true } })
  const snapshot = readDashboardSnapshot(markdown)!
  return { files, document: snapshot.configuration, findings: checkDashboardWidgets(snapshot.configuration, snapshot.values) }
}
