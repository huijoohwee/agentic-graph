import type { WorkspacePath } from '@/features/workspace-fs/types'
import type { WorkspaceFs } from '@/features/workspace-fs/types'
import { readPdfWorkspaceOutputDirRel } from '@/lib/pdf/pdfWorkspacePreferences'
import { importPdfWorkspaceMarkdown } from '@/lib/pdf/pdfWorkspaceImportedMarkdown'
import { buildPdfWorkspaceBundleFolderName } from '@/lib/pdf/pdfWorkspacePathUtils'

export async function importPdfFile(args: { fs: WorkspaceFs; file: File; parentPath: WorkspacePath }): Promise<WorkspacePath> {
  const outputDirRel = readPdfWorkspaceOutputDirRel()
  const imported = await importPdfWorkspaceMarkdown({ file: args.file, outputDirRel })
  const bundlePath = await args.fs.createFolder({
    parentPath: args.parentPath,
    name: buildPdfWorkspaceBundleFolderName(imported.name),
  })
  return args.fs.createFile({ parentPath: bundlePath, name: imported.name, text: imported.text })
}
