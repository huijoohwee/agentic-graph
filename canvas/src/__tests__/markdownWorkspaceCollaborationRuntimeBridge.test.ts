import { applyRemoteDocumentToMarkdownWorkspace } from '@/lib/markdown-workspace-runtime/useMarkdownWorkspaceCollaborationRuntimeBridge'

export async function testMarkdownWorkspaceCollaborationRuntimeBridgeCommitsProgrammaticTextForActiveDocument() {
  const setActiveMarkdownDocumentCalls: Array<Record<string, unknown>> = []
  const setActiveTextCalls: string[] = []
  const userEditedActiveTextRef = { current: false }
  let editedDuringApply = false

  const applied = await applyRemoteDocumentToMarkdownWorkspace({
    activeDocumentKey: 'docs/workspace-readme.md',
    documentKey: 'docs/workspace-readme.md',
    text: '# Remote sync\n',
    setActiveMarkdownDocument: async payload => {
      setActiveMarkdownDocumentCalls.push(payload as unknown as Record<string, unknown>)
      editedDuringApply = userEditedActiveTextRef.current
      return true
    },
    setActiveText: text => {
      setActiveTextCalls.push(text)
    },
    userEditedActiveTextRef,
  })

  if (!editedDuringApply || !userEditedActiveTextRef.current) {
    throw new Error('expected a remote edit to be marked unsaved so the saved file is not reloaded over it')
  }
  if (applied !== true) {
    throw new Error(`expected remote document apply to resolve true, got ${String(applied)}`)
  }
  if (setActiveMarkdownDocumentCalls.length !== 1) {
    throw new Error(`expected canonical markdown apply to run once, got ${setActiveMarkdownDocumentCalls.length}`)
  }
  if (setActiveTextCalls.length !== 1 || setActiveTextCalls[0] !== '# Remote sync\n') {
    throw new Error(`expected active editor text to receive the remote sync payload, got ${JSON.stringify(setActiveTextCalls)}`)
  }
}

export async function testMarkdownWorkspaceCollaborationRuntimeBridgeSkipsProgrammaticTextForInactiveOrRejectedApply() {
  const setActiveTextCalls: string[] = []

  const userEditedActiveTextRef = { current: false }
  const rejectedApply = await applyRemoteDocumentToMarkdownWorkspace({
    activeDocumentKey: 'docs/workspace-readme.md',
    documentKey: 'docs/workspace-readme.md',
    text: '# Rejected remote sync\n',
    userEditedActiveTextRef,
    setActiveMarkdownDocument: async () => false,
    setActiveText: text => {
      setActiveTextCalls.push(text)
    },
  })
  if (rejectedApply !== false) {
    throw new Error(`expected rejected remote apply to stay false, got ${String(rejectedApply)}`)
  }

  await applyRemoteDocumentToMarkdownWorkspace({
    userEditedActiveTextRef,
    activeDocumentKey: 'docs/workspace-readme.md',
    documentKey: 'docs/other.md',
    text: '# Other remote sync\n',
    setActiveMarkdownDocument: async () => true,
    setActiveText: text => {
      setActiveTextCalls.push(text)
    },
  })

  if (userEditedActiveTextRef.current) {
    throw new Error('expected rejected or inactive applies to leave the active editor unmarked')
  }
  if (setActiveTextCalls.length !== 0) {
    throw new Error(`expected editor text sync to stay scoped to successful active-document applies, got ${JSON.stringify(setActiveTextCalls)}`)
  }
}
