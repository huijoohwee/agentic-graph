import type { AppBuilderDraft } from './appBuilderTypes'

export function buildAppBuilderFullDiff(draft: AppBuilderDraft): string {
  return draft.files.map(file => {
    const body = file.text.replace(/\r\n/g, '\n').split('\n').map(line => `+${line}`).join('\n')
    return `diff --git a/${file.path} b/${file.path}\nnew file mode 100644\n--- /dev/null\n+++ b/${file.path}\n${body}`
  }).join('\n\n')
}

export function buildAppBuilderPreviewSrcDoc(html: string): string {
  const policy = "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; form-action 'none'; object-src 'none'; base-uri 'none'; frame-src 'none'; worker-src 'none'; manifest-src 'none'\">"
  return html.replace(/<meta http-equiv="Content-Security-Policy" content="[^"]*">/, policy)
}

