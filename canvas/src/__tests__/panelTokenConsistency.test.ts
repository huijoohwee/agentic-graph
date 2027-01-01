import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const PANEL_FOLDERS = [
  'src/features/panels', 'src/features/toolbar/ui', 'src/features/graph-stats', 'src/features/graph-inspector',
  'src/features/storyboard-widget-manager', 'src/features/app-building', 'src/lib/panels/views', 'src/lib/toolbar',
]
const PANEL_FILE = /(?:FloatingPanelView|BottomPanelView|PanelProjection)\.tsx$/
// Previews show document content, which keeps its own type.
const EXCLUDED = /__tests__|\.test\.|preview-panel|SkillsCommands/
const RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/(?<![\w:\-./[])(?:text-xs|text-sm|uppercase|tracking-\w+|font-medium|font-bold)(?![\w\-/:\]])/, 'panels own text size, weight and case'],
  [/(?<![\w-])(?:text|bg|border)-(?:red|amber|yellow|emerald|green|blue|sky)-\d+/, 'use the --agentic-intent-* tokens for status colours'],
  [/useGraphStore\(\s*\w+ => \w+\.uiPanel(?:TextFont|KeyValueTextSize|MicroLabelTextSize|MonospaceText|KeyValueInput)Class/, 'read typography from usePanelTypography'],
]

export function testPanelsUseSharedTypographyAndStatusTokens() {
  const files = readdirSync('src', { recursive: true, encoding: 'utf8' }).map(file => join('src', file))
    .filter(file => file.endsWith('.tsx') && !EXCLUDED.test(file)
      && (PANEL_FILE.test(file) || PANEL_FOLDERS.some(folder => file.startsWith(folder + '/'))))
  assert.ok(files.length > 100, 'expected to find the panel files')
  const problems: string[] = []
  for (const file of files) {
    readFileSync(file, 'utf8').split('\n').forEach((line, index) => {
      if (!/class(?:Name)?|['"`]/i.test(line)) return
      for (const [pattern, reason] of RULES) if (pattern.test(line)) problems.push(`${file}:${index + 1} ${reason}: ${line.trim().slice(0, 110)}`)
    })
  }
  assert.deepEqual(problems, [])
}
