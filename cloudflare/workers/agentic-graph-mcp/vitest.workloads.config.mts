import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { cloudflareTest } from '@cloudflare/vitest-pool-workers'
import { defineConfig } from 'vitest/config'

const workerDir = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(workerDir, '../../..')
process.env.WORKLOAD_BEARER_TOKEN ??= 'test-workload-bearer-secret'

export default defineConfig({
  root: repoRoot,
  plugins: [cloudflareTest({
    remoteBindings: false,
    wrangler: { configPath: path.resolve(workerDir, 'wrangler.workloads.jsonc') },
    miniflare: {
      compatibilityDate: '2026-08-22',
      bindings: {
        WORKLOAD_BEARER_TOKEN: 'test-workload-bearer-secret',
        REQUEST_LIMIT_FAIL_OPEN: 'false',
      },
    },
  })],
  test: {
    globals: false,
    fileParallelism: false,
    testTimeout: 30_000,
    include: ['cloudflare/workers/agentic-graph-mcp/test/**/*.test.ts'],
  },
})
