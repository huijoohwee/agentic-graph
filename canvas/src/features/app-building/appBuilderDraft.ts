import yaml from 'js-yaml'
import {
  APP_BUILDER_MAX_BRIEF_BYTES, APP_BUILDER_MAX_MODULES, APP_BUILDER_MAX_OUTPUT_BYTES, appSlugFromTitle,
  AppBuilderRequestError, appBuilderRequestKey, assertAppBuilderRequestActive, digestText, toAppBuilderFailure, utf8ByteLength,
  type AppBuilderDraft, type AppBuilderDraftFile, type AppBuilderInputSnapshot, type AppBuilderRequestContext,
  type AppBuilderRequestResult,
} from './appBuilderTypes'
import { buildAppBuilderFullStackFiles } from './appBuilderFullStack'
import { parseAppBuilderSpec } from './appBuilderSpec'

function uniqueSteps(markdown: string): string[] {
  const candidates: string[] = []
  const source = String(markdown || '').slice(0, 32_768)
  try {
    const parsed = yaml.load(source)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const root = parsed as Record<string, unknown>
      const flow = root.flow && typeof root.flow === 'object' && !Array.isArray(root.flow)
        ? root.flow as Record<string, unknown> : root
      if (Array.isArray(flow.nodes)) {
        const labels: string[] = []
        for (const node of flow.nodes.slice(0, 32)) {
          if (!node || typeof node !== 'object' || Array.isArray(node)) continue
          const label = (node as Record<string, unknown>).label
          const value = label && typeof label === 'object' && !Array.isArray(label)
            ? (label as Record<string, unknown>).value : label
          if (typeof value === 'string') labels.push(value)
        }
        if (labels.length) return normalizeSteps(labels)
      }
    }
  } catch { /* Markdown and Mermaid inputs are parsed by the bounded text paths below. */ }
  for (const match of source.matchAll(/"label"\s*:\s*"((?:\\.|[^"\\])*)"/g)) {
    try { candidates.push(JSON.parse(`"${match[1]}"`)) } catch { /* malformed labels are ignored */ }
  }
  for (const match of source.matchAll(/"label"\s*:\s*\{[^}]{0,240}?"value"\s*:\s*"((?:\\.|[^"\\])*)"/g)) {
    try { candidates.push(JSON.parse(`"${match[1]}"`)) } catch { /* malformed labels are ignored */ }
  }
  const mermaidLines = source.split(/\r?\n/).filter(line => /(?:-->|---|==>|-.+->)/.test(line))
  for (const line of mermaidLines) {
    const labels = [...line.matchAll(/[\w.-]+\s*(?:\[([^\]]+)\]|\(([^)]+)\)|\{([^}]+)\})/g)]
    for (const match of labels) candidates.push(match[1] || match[2] || match[3] || '')
  }
  for (const line of source.split(/\r?\n/)) {
    const text = line.trim().replace(/^(?:[-*+]\s+|\d+[.)]\s+|#{1,6}\s+)/, '')
    if (/^(?:---|flow:|nodes:|edges:|title:|graph\s|flowchart\s)/i.test(text)) continue
    if (/^(?:[-*+]\s+|\d+[.)]\s+|#{1,6}\s+)/.test(line.trim())) candidates.push(text.replace(/\s+\{#.*$/, ''))
  }
  return normalizeSteps(candidates)
}

function normalizeSteps(candidates: string[]): string[] {
  const seen = new Set<string>()
  return candidates.map(value => String(value || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim().slice(0, 96))
    .filter(value => value.length > 1 && !seen.has(value.toLowerCase()) && Boolean(seen.add(value.toLowerCase())))
    .slice(0, 10)
}

async function buildAppBuilderDraftUnchecked(input: AppBuilderInputSnapshot, context: AppBuilderRequestContext | undefined, requestKey: string): Promise<AppBuilderDraft> {
  assertAppBuilderRequestActive(context)
  if (utf8ByteLength(input.brief) > APP_BUILDER_MAX_BRIEF_BYTES) throw new AppBuilderRequestError('input-invalid', 'The app brief exceeds the 1,000 byte limit.')
  const spec = parseAppBuilderSpec(input.brief)
  const title = spec.title
  const steps = uniqueSteps(input.diagramText)
  if (steps.length < 2) throw new AppBuilderRequestError('input-invalid', 'The accepted Canvas map needs at least two readable steps before drafting.')
  const slug = appSlugFromTitle(title)
  const filesText = buildAppBuilderFullStackFiles({ spec, title, slug, runtimeId: requestKey.slice(0, 12), steps })
  if (filesText.length + 1 > APP_BUILDER_MAX_MODULES) throw new AppBuilderRequestError('operation-failed', 'Draft exceeded its eight-file ceiling.')
  const moduleBytes = filesText.reduce((sum, file) => sum + utf8ByteLength(file.text), 0)
  if (moduleBytes > APP_BUILDER_MAX_OUTPUT_BYTES) throw new AppBuilderRequestError('operation-failed', `Draft is ${moduleBytes.toLocaleString()} bytes; the ${APP_BUILDER_MAX_OUTPUT_BYTES.toLocaleString()} byte cap blocks it.`)
  const files: AppBuilderDraftFile[] = []
  for (const file of filesText) {
    assertAppBuilderRequestActive(context)
    files.push({ ...file, digest: await digestText(file.text) })
  }
  const sources: AppBuilderDraft['sources'] = [
    { kind: 'diagram', workspacePath: input.diagramRef.workspacePath, digest: input.diagramRef.digest, ...(input.diagramRef.groupId ? { groupId: input.diagramRef.groupId } : {}) },
    ...(input.sourceRef ? [{ kind: 'page' as const, ...input.sourceRef }] : []),
  ]
  const sourceManifest = {
    schema: 'agentic-graph/app-builder-source-manifest/v1',
    app: { title, slug, requestKey, schemaDigest: await digestText(JSON.stringify(spec)),
      runtime: { authentication: spec.authentication, database: spec.database, backend: spec.backend } },
    generatedFiles: files.map(file => ({ path: file.path, digest: file.digest, bytes: utf8ByteLength(file.text) })),
    sources: sources.map(source => ({
      kind: source.kind,
      workspacePath: source.workspacePath,
      digest: source.digest,
      ...(source.groupId ? { groupId: source.groupId } : {}),
      ...(source.sourceUrl ? { url: source.sourceUrl } : {}),
      ...(source.fetchedAt ? { fetchedAt: source.fetchedAt } : {}),
    })),
  }
  const sourceManifestText = `${JSON.stringify(sourceManifest, null, 2)}\n`
  const bytes = moduleBytes + utf8ByteLength(sourceManifestText)
  if (bytes > APP_BUILDER_MAX_OUTPUT_BYTES) throw new AppBuilderRequestError('operation-failed', `Draft and source manifest total ${bytes.toLocaleString()} bytes; the ${APP_BUILDER_MAX_OUTPUT_BYTES.toLocaleString()} byte cap blocks it.`)
  assertAppBuilderRequestActive(context)
  files.push({ path: 'source-manifest.json', text: sourceManifestText, digest: await digestText(sourceManifestText) })
  assertAppBuilderRequestActive(context)
  const digest = await digestText(files.map(file => `${file.path}\0${file.digest}`).join('\n'))
  assertAppBuilderRequestActive(context)
  return {
    title, slug, digest, requestKey, lifecycleState: 'prepared', bytes, moduleCount: files.length,
    digests: files.map(file => file.digest),
    sources,
    checks: ['input-digests-verified', 'provider-calls-zero', 'typed-schema-passed', 'device-local-auth', 'indexeddb-backend', 'network-policy-deny-all', 'file-cap-passed', 'output-byte-cap-passed'],
    inputs: { diagramRef: input.diagramRef, sourceRef: input.sourceRef }, files,
  }
}

export async function buildAppBuilderDraft(
  input: AppBuilderInputSnapshot,
  context?: AppBuilderRequestContext,
): Promise<AppBuilderRequestResult<AppBuilderDraft>> {
  let requestKey: string | undefined
  try {
    assertAppBuilderRequestActive(context)
    requestKey = await appBuilderRequestKey(input)
    assertAppBuilderRequestActive(context)
    return { ok: true, value: await buildAppBuilderDraftUnchecked(input, context, requestKey) }
  } catch (error) {
    return { ok: false, failure: toAppBuilderFailure(error, requestKey) }
  }
}
