import type { AppBuilderDraft, AppBuilderDraftFile } from './appBuilderTypes'

export const APP_BUILDER_PREVIEW_SANDBOX = 'allow-scripts allow-forms'

export function buildAppBuilderFullDiff(draft: AppBuilderDraft): string {
  return draft.files.map(file => {
    const body = file.text.replace(/\r\n/g, '\n').split('\n').map(line => `+${line}`).join('\n')
    return `diff --git a/${file.path} b/${file.path}\nnew file mode 100644\n--- /dev/null\n+++ b/${file.path}\n${body}`
  }).join('\n\n')
}

export function buildAppBuilderPreviewSrcDoc(files: readonly AppBuilderDraftFile[]): string {
  const entry = files.find(file => file.path === 'index.html')?.text || ''
  const script = files.find(file => file.path === 'app.js')?.text || ''
  const style = files.find(file => file.path === 'app.css')?.text || ''
  const policy = "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; form-action 'none'; object-src 'none'; base-uri 'none'; frame-src 'none'; worker-src 'none'; manifest-src 'none'\">"
  return entry.replace(/<meta http-equiv="Content-Security-Policy" content="[^"]*">/, policy)
    .replace(/<link rel="icon" href="\.\/icon\.svg"[^>]*>/, '')
    .replace('<link rel="stylesheet" href="./app.css">', `<style>${style}</style>`)
    .replace('<script type="module" src="./app.js"></script>', `<script type="module">${script}</script>`)
}
