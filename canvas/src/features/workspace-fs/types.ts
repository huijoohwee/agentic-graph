export type WorkspaceEntryKind = 'file' | 'folder'

export type WorkspacePath = string
export type WorkspaceDeleteMode = 'workspace' | 'repository'

export type WorkspaceEntry = {
  path: WorkspacePath
  parentPath: WorkspacePath | null
  kind: WorkspaceEntryKind
  name: string
  /** Read-only Explorer projection. Image bytes stay with the asset service. */
  savedAsset?: { url: string; sourceUrl?: string } | { status?: string }
  text?: string
  updatedAtMs: number
  /** Durable provenance for restoring references after a collection migration. */
  previousPaths?: WorkspacePath[]
}

export type WorkspaceFsMutationOptions = {
  mirrorToHost?: boolean
  allowInitializationSeedDelete?: boolean
}

export type WorkspaceFsWriteOptions = WorkspaceFsMutationOptions & { expectedText?: string | null }
export class WorkspaceSourceTextConflictError extends Error {
  constructor() { super('Workspace source changed in another tab. Reload before saving; stored data was retained.') }
}

export type WorkspaceFs = {
  ensureSeed: () => Promise<boolean>
  listEntries: () => Promise<WorkspaceEntry[]>
  readFileText: (path: WorkspacePath) => Promise<string | null>
  writeFileText: (path: WorkspacePath, text: string, options?: WorkspaceFsWriteOptions) => Promise<void>
  createFile: (args: { parentPath: WorkspacePath; name: string; text: string; requireExactPath?: boolean } & WorkspaceFsMutationOptions) => Promise<WorkspacePath>
  createFolder: (args: { parentPath: WorkspacePath; name: string; requireExactPath?: boolean } & WorkspaceFsMutationOptions) => Promise<WorkspacePath>
  deleteEntry: (path: WorkspacePath, options?: WorkspaceFsWriteOptions) => Promise<void>
}

export type WorkspaceOutlineItem = {
  id: string
  text: string
  level: number
  line: number
}

export type WorkspaceBacklink = {
  fromPath: WorkspacePath
  line: number
  lineText: string
}
