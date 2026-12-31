import assert from 'node:assert/strict'
import { headingAnchorId, slugify } from 'grph-shared/markdown/slugify'
import { restoreMarkdownLinkSource } from 'grph-shared/markdown/wikiLinks'
import { buildWorkspaceDocumentLinkIndex, extractMarkdownDocumentLinks, findMarkdownAnchorLine, resolveWorkspaceDocumentLink } from '@/features/markdown-explorer/documentLinks'
import { computeMarkdownOutline } from '@/features/markdown-explorer/outline'
import { lexMarkdown } from '@/features/markdown/ui/markdownPreviewLex'
import { buildTocTree } from '@/features/markdown/ui/markdownSectionUtils'
import { applyParser, builtInParsers, registerParser, resetParsers, toParserId } from '@/features/parsers'

const GUIDE = '# 指南\n\n## 安装\n\nSee [[#配置说明]] and [steps](#安装).\n\n## 配置说明\n\nText.\n\n## Install\n\n## 安装\n'

export function testHeadingAnchorIdKeepsEveryScriptAndEveryAsciiId() {
  const scripts = ['安装', '配置说明', '한국어 설정', 'Привет, мир', 'ภาษาไทย', 'Überblick']
  assert.deepEqual(scripts.map(headingAnchorId), ['安装', '配置说明', '한국어-설정', 'привет-мир', 'ภาษาไทย', 'überblick'])
  for (const id of scripts.map(headingAnchorId)) assert.equal(headingAnchorId(id), id, 'an id names itself')
  assert.equal(headingAnchorId('U\u0308berblick'), headingAnchorId('Überblick'), 'composed and decomposed text agree')
  for (const text of ['Install', "Don't  stop!", 'v1.2_beta — "final"', '📖 Main Content', 'ℹ️ Info', '1️⃣ Setup', 'Foo™', '① Step', '🎉', '', '---']) {
    assert.equal(headingAnchorId(text), slugify(text), text)
  }
  assert.equal(slugify('安装'), 'x', 'saved graph, file and URL ids keep their rule')
}

export function testNonLatinHeadingsAgreeAcrossViewerOutlineAndLinks() {
  const expected = ['指南', '安装', '配置说明', 'install', '安装-1']
  const { tokens } = lexMarkdown(GUIDE)
  const headings = tokens.filter(token => token.type === 'heading') as unknown as { id: string }[]
  assert.deepEqual(headings.map(heading => heading.id), expected)
  assert.deepEqual(computeMarkdownOutline(GUIDE).map(item => item.id), expected)
  assert.deepEqual(buildTocTree(tokens)[0]?.children.map(item => item.id), expected.slice(1))

  const index = buildWorkspaceDocumentLinkIndex(['/guide.md'])
  const lines = extractMarkdownDocumentLinks('[[guide#安装]] [[guide#配置说明]] [x](./guide.md#配置说明) [y](guide.md#%E9%85%8D%E7%BD%AE%E8%AF%B4%E6%98%8E)').map(({ href }) => {
    const link = resolveWorkspaceDocumentLink(index, href, '/hub.md')
    return link?.kind === 'document' && link.anchorId ? findMarkdownAnchorLine(GUIDE, link.anchorId) : null
  })
  assert.deepEqual(lines, [3, 7, 7, 7])
}

export function testNonLatinSectionLinksKeepTheirSourceAndGraphTarget() {
  const source = 'See [[#配置说明]], [steps](#安装), [page](./中文.md#安装) and [ext](https://example.com/安装?q=a%20b).'
  const paragraph = lexMarkdown(source).tokens[0] as unknown as { tokens: { type: string; href?: string; tokens?: { text: string }[] }[] }
  const serialized = paragraph.tokens.map(token => token.type === 'link' ? `[${token.tokens?.[0]?.text}](${token.href})` : (token as unknown as { text: string }).text).join('')
  assert.match(serialized, /%E5%AE%89/, 'rendering encodes the target')
  assert.equal(restoreMarkdownLinkSource(serialized, source), source)

  assert.equal(restoreMarkdownLinkSource('[a](\uD800b)', '[a](\uD800b)'), '[a](\uD800b)', 'malformed text must not stop a save')

  resetParsers()
  builtInParsers.forEach(parser => registerParser(parser))
  const graph = applyParser(toParserId('markdown'), { name: 'guide.md', text: GUIDE })!.graphData
  const anchors = graph.nodes.filter(node => node.type === 'Anchor').map(node => node.id)
  for (const id of ['指南', '安装', '配置说明', 'install']) assert(anchors.includes(`anchor:md:guide:${id}`), `${id} in ${anchors.join(', ')}`)
  const targets = graph.edges.filter(edge => edge.label === 'pointsTo').map(edge => edge.target)
  assert.deepEqual([...new Set(targets)].sort(), ['anchor:md:guide:安装', 'anchor:md:guide:配置说明'].sort())
}
