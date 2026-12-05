import { AUTHOR_DIAGRAM_AGENT_READY_TOOL_IDS } from './authorDiagramAgentReadyContract.mjs'
import { createWorkspaceRuntimeCommand, type WorkspaceRuntimeCommandAuthorDiagramArgs } from './workspaceRuntimeCommand'
import type { AgentReadyToolContract, WebMcpTool, WebMcpToolInput } from './webMcpRuntimeTypes'

export const buildAuthorDiagramWebMcpToolBuilders = (
  findContract: (name: string) => AgentReadyToolContract,
): Record<string, () => WebMcpTool> => {
  const contract = findContract(AUTHOR_DIAGRAM_AGENT_READY_TOOL_IDS.authorDiagram)
  return {
    [AUTHOR_DIAGRAM_AGENT_READY_TOOL_IDS.authorDiagram]: () => ({
      name: contract.webName,
      title: contract.title,
      description: contract.description,
      inputSchema: contract.inputSchema,
      outputSchema: contract.outputSchema,
      annotations: contract.annotations,
      execute: async (input?: WebMcpToolInput) => {
        const command = (typeof window !== 'undefined' && window.agenticGraphWorkspaceCommand)
          ? window.agenticGraphWorkspaceCommand
          : createWorkspaceRuntimeCommand()
        return await command.authorDiagram((input || {}) as WorkspaceRuntimeCommandAuthorDiagramArgs)
      },
    }),
  }
}
