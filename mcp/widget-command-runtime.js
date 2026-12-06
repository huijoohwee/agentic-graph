import {
  applyDashboardWidgetCommand,
  buildDashboardWidgetToolContract,
  DASHBOARD_WIDGETS_PATH,
  parseDashboardWidgets,
  resolveWidgetCommand,
} from '../canvas/src/components/DashboardCanvas/dashboardWidgetContract.mjs';

export const WIDGET_COMMAND_TOOL = buildDashboardWidgetToolContract().webName;

export const buildWidgetCommandToolDefinition = () => {
  const contract = buildDashboardWidgetToolContract();
  return {
    ...contract,
    name: WIDGET_COMMAND_TOOL,
    description: `${contract.description} This stdio tool returns an authored document, not a claim that browser IndexedDB was changed. Import it at the returned path or use workspace_artifact for an explicitly configured host workspace.`,
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false, idempotentHint: true },
  };
};

export const runWidgetCommand = (input = {}) => {
  const request = resolveWidgetCommand(input);
  if (request.operation === 'create') {
    if (!request.registryEntryId) {
      throw new Error('Registry Widget Card creation requires a non-empty registryEntryId.');
    }
    const layoutVariantId = request.layoutVariantId || 'default';
    const baseDoc = parseDashboardWidgets(JSON.stringify({ version: 1, widgets: {} }));
    baseDoc.widgets[request.id] = {
      title: request.registryEntryId,
      template: 'text',
      visible: true,
      markdown: `Registry Widget Card \`${request.registryEntryId}\` (${layoutVariantId})`,
    };
    const storyboardCardMarkdown = [
      '---',
      `title: "Widget Card - ${request.id}"`,
      'flow:',
      '  nodes:',
      `    - id: "${request.id}"`,
      `      label: "${request.registryEntryId}"`,
      '      type: "WidgetCard"',
      `      registryEntryId: "${request.registryEntryId}"`,
      `      layoutVariantId: "${layoutVariantId}"`,
      '      x: 120',
      '      y: 120',
      '  edges: []',
      '---',
      '',
      `# ${request.registryEntryId}`,
      '',
    ].join('\n');
    return {
      ok: true,
      operation: 'create',
      id: request.id,
      registryEntryId: request.registryEntryId,
      layoutVariantId,
      surface: 'document',
      path: DASHBOARD_WIDGETS_PATH,
      document: parseDashboardWidgets(JSON.stringify(baseDoc)),
      markdown: storyboardCardMarkdown,
    };
  }
  return {
    ...applyDashboardWidgetCommand(input.document ?? { version: 1, widgets: {} }, input),
    surface: 'document',
  };
};
