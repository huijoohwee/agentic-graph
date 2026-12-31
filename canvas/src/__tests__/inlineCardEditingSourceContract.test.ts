import { readFileSync } from 'node:fs'

const readUtf8 = (relativePath: string) => {
  return readFileSync(new URL(relativePath, import.meta.url), 'utf8')
}

export function testInlineCardEditingStaysSharedAcrossSurfaces() {
  const sharedEditor = [
    readUtf8('../lib/cards/CardInlineTextEditor.tsx'),
    readUtf8('../lib/cards/CardInlineTextEditingSurface.tsx'),
    readUtf8('../lib/cards/CardInlineTextDisplaySurface.tsx'),
  ].join('\n')
  const animatic = readUtf8('../components/AnimaticCanvas.tsx')
  const markdownKanban = readUtf8('../features/markdown/ui/kanban/KanbanCard.tsx')
  const graphKanban = readUtf8('../features/graph-data-table/ui/GraphDataTableKanbanView.tsx')
  const storyboardWidgetInspector = readUtf8('../components/StoryboardWidget/StoryboardWidgetInspector.tsx')
  const storyboard = readUtf8('../components/StoryboardCanvas.tsx')
  const sharedCardFields = readUtf8('../lib/cards/graphNodeCardFields.ts')
  const graphStoreSync = readUtf8('../features/graph-inspector/lib/applyRecordCellUpdateToGraphStore.ts')
  const graphRecordDb = readUtf8('../lib/graph-record-db/graphRecordDb.impl.ts')
  const commandMenus = readUtf8('../lib/cards/CardInlineTextCommandMenus.tsx')
  const commandMenuItems = readUtf8('../lib/command-menu/inlineCommandMenuItems.ts')
  const blockInlineMenus = readUtf8('../lib/markdown-core/ui/markdownBlockContainerCore.inlineMenusOverlay.tsx')
  const commandCatalog = readUtf8('../lib/command-menu/inlineCommandMenuCatalog.ts') + readUtf8('../lib/command-menu/inlineMediaCommandCandidates.ts')
  const storyboardModel = readUtf8('../components/StoryboardCanvas/storyboardModel.ts')

  for (const snippet of [
    'PanelTextInput',
    'PanelTextarea',
    'buildFloatingPanelChatComposerOverlayParts',
    'FloatingPanelChatComposerMediaOverlay',
    'TextareaInvocationMediaAttachment',
    'projectedMediaAttachments',
    'CardInlineTextCommandMenus',
    'markdownCommandMenus = true',
    'markdownCommandMenus !== false && multiline === true',
    'onDoubleClick',
    'editActivation',
    "editActivation = 'doubleClick'",
    "editActivation !== 'click'",
    'event.key === \'Escape\'',
    'event.key === \'Enter\' && (event.metaKey || event.ctrlKey)',
    'editRequestKey',
    'onEditingChange',
  ]) {
    if (!sharedEditor.includes(snippet)) {
      throw new Error(`expected shared inline card editor contract snippet: ${snippet}`)
    }
  }
  for (const snippet of [
    'MarkdownBlockContainerCommandMenu',
    'Slash commands',
    'Variable commands',
    'Keyword commands',
    'buildMarkdownVariableToken',
    'INLINE_SLASH_COMMAND_ACTIONS',
    'INLINE_VARIABLE_COMMAND_ACTIONS',
    'collectInlineKeywordCommandCandidates',
    'INLINE_MEDIA_INSERT_KIND_BY_VARIABLE_ACTION_ID',
    'INLINE_MEDIA_VARIABLE_KEY_BY_ACTION_ID',
    'parseInlineVariableCommandQuery',
    'collectInlineMediaCommandCandidates',
    'buildInlineMediaEmbed',
    'insert-image',
    'insert-video',
  ]) {
    if (!commandMenus.includes(snippet)) {
      throw new Error(`expected shared card command menu contract snippet: ${snippet}`)
    }
  }
  for (const snippet of [
    'buildInlineMediaCommandMenuItem',
    'candidate: InlineMediaCommandCandidate',
    'thumbnailKind: args.candidate.kind',
    'thumbnailUrl: args.candidate.thumbnailUrl',
  ]) {
    if (!commandMenuItems.includes(snippet)) {
      throw new Error(`expected shared command menu item owner to preserve inline media thumbnail metadata: ${snippet}`)
    }
  }
  for (const snippet of [
    'INLINE_SLASH_COMMAND_ACTIONS',
    'INLINE_VARIABLE_COMMAND_ACTIONS',
    'INLINE_MEDIA_INSERT_KIND_BY_VARIABLE_ACTION_ID',
    'INLINE_MEDIA_VARIABLE_KEY_BY_ACTION_ID',
    'mediaCommandCandidates',
    'buildInlineMediaCommandMenuItem',
    'applyMediaCommandCandidate(candidate)',
    'fallbackCandidate ? applyMediaCommandCandidate(fallbackCandidate) : applyTurnInto(kind)',
    'applyTurnInto(kind)',
  ]) {
    if (!blockInlineMenus.includes(snippet)) {
      throw new Error(`expected markdown block command menu to reuse shared inline command catalog: ${snippet}`)
    }
  }
  for (const snippet of [
    'INLINE_SLASH_COMMAND_ACTIONS',
    'INLINE_VARIABLE_COMMAND_ACTIONS',
    'INLINE_KEYWORD_COMMAND_ACTIONS',
    'INLINE_MEDIA_COMMAND_ENTRY_LABELS',
    'INLINE_MEDIA_INSERT_KIND_BY_VARIABLE_ACTION_ID',
    'INLINE_MEDIA_VARIABLE_KEY_BY_ACTION_ID',
    'collectInlineMediaCommandCandidates',
    'buildInlineMediaEmbed',
    'resolveInlineMediaThumbnailUrl',
    'parseInlineVariableCommandQuery',
    'isInlineVariableKey',
  ]) {
    if (!commandCatalog.includes(snippet)) {
      throw new Error(`expected shared inline command catalog to own ${snippet}`)
    }
  }
  for (const snippet of [
    'buildStoryboardInlineMediaCommandContext',
    'STORYBOARD_INLINE_MEDIA_CONTEXT_VIDEO_KINDS',
    "pushUrl('videoUrl', media.sourceUrl || media.url)",
    "pushUrl('thumbnailUrl', media.thumbnailUrl)",
  ]) {
    if (!storyboardModel.includes(snippet)) {
      throw new Error(`expected Storyboard model to own inline media command context snippet: ${snippet}`)
    }
  }

  for (const text of [animatic, markdownKanban, graphKanban, storyboardWidgetInspector, storyboard]) {
    if (!text.includes('CardInlineTextEditor')) {
      throw new Error('expected all card surfaces to reuse the shared inline card editor')
    }
  }

  for (const snippet of [
    'GRAPH_NODE_CARD_TEXT_FIELDS',
    'GRAPH_NODE_CARD_OUTPUT_PROPERTY_KEYS',
    'buildGraphNodeCanonicalTextPatch',
    'readGraphNodeCardTitle',
  ]) {
    if (!sharedCardFields.includes(snippet)) {
      throw new Error(`expected shared graph-node card field helper snippet: ${snippet}`)
    }
  }

  if (!graphKanban.includes('onUpdateCell?: (rowId: string, columnId: string, nextValue: unknown) => void')) {
    throw new Error('expected workflow kanban surface to own inline cell updates through a shared callback')
  }
  for (const snippet of [
    'updateStoryboardCanonicalProperty',
    'STORYBOARD_SUMMARY_PROPERTY_KEYS',
    'STORYBOARD_OUTPUT_PROPERTY_KEYS',
    'STORYBOARD_ACTION_PROPERTY_KEYS',
    'STORYBOARD_DIALOGUE_PROPERTY_KEYS',
    "canonicalKey: 'summary'",
    "canonicalKey: 'output'",
    "canonicalKey: 'action'",
    "canonicalKey: 'dialogue'",
    'setGraphDataPreservingLayout({',
    'nodes: graphData.nodes.map(node =>',
  ]) {
    if (!storyboard.includes(snippet)) {
      throw new Error(`expected storyboard inline editing to canonicalize text properties through shared property keys: ${snippet}`)
    }
  }

  if (!storyboardWidgetInspector.includes('onPatchSelectedNodeProperties')) {
    throw new Error('expected Storyboard Widget inspector to commit shared card edits through the selected-node property owner callback')
  }
  if (!storyboardWidgetInspector.includes('editActivation="click"')) {
    throw new Error('expected Storyboard Widget Card inspector to allow inline editing through the shared CardInlineTextEditor activation contract')
  }
  for (const snippet of ['beatEditSession', 'handleCommitBeatFieldEdit', 'commitTimelineFrontmatterMeta', 'updateGraphMetadata({', "updateNode(resolvedNodeId, {"]) {
    if (!animatic.includes(snippet)) {
      throw new Error(`expected Animatic to route shared card edits and timeline mutations through graph-owned upstream owners: ${snippet}`)
    }
  }

  if (!graphStoreSync.includes("if (normalizedValue == null) delete properties[key]")) {
    throw new Error('expected graph-store sync to delete cleared inline card values instead of persisting stale blanks')
  }
  if (!graphRecordDb.includes('if (normalizedValue == null) delete data[columnId]')) {
    throw new Error('expected graph-table db writes to delete cleared inline card values at the source row document')
  }
}
