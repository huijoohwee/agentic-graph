import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runLocalViteBrowserSmoke } from './lib/run-local-vite-browser-smoke.mjs'

const scriptDirectory = dirname(fileURLToPath(import.meta.url))
const canvasRoot = resolve(scriptDirectory, '..')
const repositoryRoot = resolve(scriptDirectory, '../..')
const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm'
const authoredSourceDocumentName = 'agentic-graph-ar-vr-xr-runtime-readiness-demo.md'

function readGitText(args) {
  return String(execFileSync('git', ['-C', repositoryRoot, ...args], { encoding: 'utf8' }) || '').trim()
}

function prepareExactCandidate(expectedHead, expectedBranch, expectedStatus) {
  execFileSync(npmCommand, ['run', 'predev'], {
    cwd: canvasRoot,
    env: process.env,
    stdio: 'inherit',
  })
  const preparedHead = readGitText(['rev-parse', 'HEAD'])
  const preparedBranch = readGitText(['branch', '--show-current']) || 'detached'
  const preparedStatus = readGitText(['status', '--porcelain', '--untracked-files=all'])
  if (
    preparedHead !== expectedHead
    || preparedBranch !== expectedBranch
    || preparedStatus !== expectedStatus
  ) {
    throw new Error(
      'Chat natural-language browser proof preparation changed the exact candidate '
      + `(head=${preparedHead}, branch=${preparedBranch}, dirty=${Boolean(preparedStatus)})`,
    )
  }
}

async function run() {
  const candidateHead = readGitText(['rev-parse', 'HEAD'])
  const candidateBranch = readGitText(['branch', '--show-current']) || 'detached'
  const candidateStatus = readGitText(['status', '--porcelain', '--untracked-files=all'])
  const isBoundAgentBranch = /^agent\/[^/]+\/.+/.test(candidateBranch)
  if (candidateStatus && !isBoundAgentBranch && process.env.AG_ALLOW_DIRTY_WORKTREE_SMOKE !== '1') {
    throw new Error('Chat natural-language browser proof requires a clean exact-HEAD worktree')
  }
  const isolatedWorkspaceRoot = await mkdtemp(
    join(resolve(repositoryRoot, '..'), '.chat-natural-language-smoke-'),
  )
  const isolatedRepositoryRoot = join(isolatedWorkspaceRoot, 'repository')
  const isolatedDocsRoot = join(isolatedRepositoryRoot, 'docs')
  const isolatedOutputDocsRoot = join(isolatedRepositoryRoot, 'docs_')
  const isolatedAgenticDocsRoot = join(isolatedWorkspaceRoot, 'agentic-canvas-os', 'docs')
  const isolatedWorkspaceSeedsRoot = join(isolatedWorkspaceRoot, 'workspace-seeds')
  const isolatedChatLogRoot = join(isolatedRepositoryRoot, 'chat-log')
  await Promise.all([
    mkdir(isolatedDocsRoot, { recursive: true }),
    mkdir(isolatedOutputDocsRoot, { recursive: true }),
    mkdir(isolatedAgenticDocsRoot, { recursive: true }),
    mkdir(isolatedWorkspaceSeedsRoot, { recursive: true }),
    mkdir(isolatedChatLogRoot, { recursive: true }),
  ])
  process.env.VITE_WORKSPACE_INITIALIZATION_DOCS_ABS_ROOT = isolatedDocsRoot
  process.env.VITE_WORKSPACE_INITIALIZATION_AGENTIC_CANVAS_OS_DOCS_ABS_ROOT = isolatedAgenticDocsRoot
  process.env.VITE_AGENTIC_OS_WORKSPACE_SEEDS_READ_ABS_ROOT = isolatedWorkspaceSeedsRoot
  process.env.VITE_WORKSPACE_INITIALIZATION_CHAT_LOG_ABS_ROOT = isolatedChatLogRoot
  process.env.VITE_WORKSPACE_DOCS_MIRROR_STORAGE_FALLBACK_ENABLED = '0'
  process.env.VITE_WORKSPACE_SEED_SYNC_ENABLED = '0'
  process.env.VITE_AGENTIC_OS_GITHUB_WRITE_ENABLED = '0'
  process.env.VITE_AGENTIC_OS_GITHUB_WRITE_BASE_URL = ''
  process.env.VITE_AGENTIC_OS_STORAGE_BASE_URL = ''
  process.env.VITE_AGENTIC_OS_STORAGE_WORKSPACE_ID = ''
  process.env.VITE_AGENTIC_OS_STORAGE_CHAT_SESSION_TOKEN = ''
  process.env.AGENTIC_OS_CHAT_PROXY_ALLOWED_HOSTS = 'localhost,127.0.0.1,0.0.0.0'
  process.env.AGENTIC_OS_SOURCE_REVISION = candidateHead
  process.env.AG_CHAT_NATURAL_LANGUAGE_EXPECTED_HEAD = candidateHead
  process.env.AG_CHAT_NATURAL_LANGUAGE_EXPECTED_BRANCH = candidateBranch
  process.env.AG_CHAT_NATURAL_LANGUAGE_SOURCE_DOCUMENT = authoredSourceDocumentName
  delete process.env.VITE_AGENTIC_OS_RUN_READY_DEMO
  delete process.env.VITE_AGENTIC_OS_RUN_READY_REPO_LOCAL

  try {
    prepareExactCandidate(candidateHead, candidateBranch, candidateStatus)
    await runLocalViteBrowserSmoke({
      logLabel: 'chat-natural-language-invocation-browser-smoke',
      devServerPort: String(process.env.AG_CHAT_NATURAL_LANGUAGE_SMOKE_PORT || '4187'),
      devServerPath: '/',
      baseUrlEnvName: 'AG_CHAT_NATURAL_LANGUAGE_SMOKE_BASE_URL',
      verifierCommand: process.execPath,
      verifierArgs: ['scripts/verify_chat_natural_language_invocation_browser_smoke.mjs'],
      verifierFailureLabel: 'Chat natural-language invocation browser smoke',
      prepareBeforeStart: false,
      devServerStartMode: 'vite-runner',
      existingServerPolicy: 'forbid',
    })
  } finally {
    await rm(isolatedWorkspaceRoot, { recursive: true, force: true })
  }
}

run().catch(error => {
  console.error(error)
  process.exit(1)
})
