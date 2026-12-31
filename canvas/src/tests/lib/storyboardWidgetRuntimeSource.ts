import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const RUNTIME_DIRECTORY = 'src/components/StoryboardWidgetCanvas/runtime'

// The runtime scene hook was split; together these modules hold the behaviour its source contracts describe.
export const readStoryboardWidgetRuntimeSceneSource = (): string => [
  'useStoryboardWidgetRuntimeScene.ts',
  'useStoryboardWidgetCollectiveSeed.ts',
  'useStoryboardWidgetDomCollectiveRecovery.ts',
  'storyboardWidgetCollectiveSeedPlacement.ts',
  'storyboardWidgetRuntimeSceneDiagnostics.ts',
].map(file => readFileSync(resolve(process.cwd(), RUNTIME_DIRECTORY, file), 'utf8')).join('\n')
