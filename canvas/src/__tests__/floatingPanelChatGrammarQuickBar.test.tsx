import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { Simulate } from 'react-dom/test-utils'
import { FloatingPanelChatComposer } from '@/features/chat/floatingPanelChat/FloatingPanelChatComposer'
import { initJsdomHarness } from '@/tests/lib/jsdomHarness'
import { mountReactRoot, unmountReactRoot, waitForFrames } from '@/tests/lib/reactRootHarness'

export async function testFloatingPanelChatComposerGrammarQuickBarSeedsSigilsAndMenus() {
  const { dom, restore } = initJsdomHarness()
  const container = dom.window.document.createElement('section')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container as unknown as HTMLElement)
  let submissions = 0

  function Harness() {
    const [input, setInput] = React.useState('')
    return (
      <form onSubmit={event => { event.preventDefault(); submissions += 1 }}><FloatingPanelChatComposer
        input={input}
        setInput={setInput}
        markdownText={'---\nproject: agentic-graph\n---\n# Brief'}
        isLoading={false}
        isSubmitDisabled={false}
        uiPanelTextFontClass="text-sm"
        placeholder="Ask a question"
      /></form>
    )
  }

  try {
    await mountReactRoot(root, React.createElement(Harness), {
      window: dom.window as unknown as Window,
      frames: 2,
    })

    const quickBar = container.querySelector('[data-kg-chat-grammar-quick-bar="true"]') as HTMLElement | null
    if (!quickBar) throw new Error('expected FloatingPanel chat composer to render the grammar quick bar')

    const editor = container.querySelector('[data-kg-chat-input="1"]') as HTMLElement | null
    const commandProxy = container.querySelector('[data-kg-card-inline-viewer-edit-command-proxy="1"]') as HTMLTextAreaElement | null
    if (!editor || !commandProxy) throw new Error('expected FloatingPanel chat shared Card/Widget editor and command proxy')

    const slashButton = container.querySelector('[data-kg-chat-grammar-quick-bar-token="/"]') as HTMLButtonElement | null
    if (!slashButton) throw new Error('expected grammar quick bar slash token button')

    await act(async () => {
      slashButton.click()
      await waitForFrames(dom.window as unknown as Window, 2)
    })

    if (commandProxy.value !== '/') {
      throw new Error(`expected slash quick bar button to seed slash token at caret, got ${JSON.stringify(commandProxy.value)}`)
    }
    const slashMenu = dom.window.document.querySelector('section[aria-label="Chat slash commands"]')
    if (!slashMenu) throw new Error(`expected slash quick bar token to mount the slash command menu, html=${container.innerHTML}`)

    await act(async () => {
      editor.textContent = 'Tell me'
      Simulate.input(editor)
      await waitForFrames(dom.window as unknown as Window, 2)
    })

    const keywordButton = container.querySelector('[data-kg-chat-grammar-quick-bar-token="#"]') as HTMLButtonElement | null
    if (!keywordButton) throw new Error('expected grammar quick bar keyword token button')

    await act(async () => {
      keywordButton.click()
      await waitForFrames(dom.window as unknown as Window, 2)
    })

    const keywordValue = String(commandProxy.value || '')
    if (keywordValue !== 'Tell me #') {
      throw new Error(`expected keyword quick bar button to append a spaced token at the caret, got ${JSON.stringify(keywordValue)}`)
    }
    const keywordMenu = dom.window.document.querySelector('section[aria-label="Chat runtime invocations"]')
    if (!keywordMenu) throw new Error('expected keyword quick bar token to mount the runtime invocation menu')

    await act(async () => {
      editor.textContent = 'Use'
      Simulate.input(editor)
      await waitForFrames(dom.window as unknown as Window, 2)
    })
    const bindingButton = container.querySelector<HTMLButtonElement>('[data-kg-chat-grammar-quick-bar-token="@"]')
    if (!bindingButton) throw new Error('expected the context invocation control')
    await act(async () => {
      bindingButton.click()
      await waitForFrames(dom.window as unknown as Window, 2)
    })
    if (String(commandProxy.value) !== 'Use @') throw new Error('expected @ to preserve the preceding draft')
    const bindingMenu = dom.window.document.querySelector('section[aria-label="Chat variable commands"]')
    if (!bindingMenu) throw new Error('expected @ to open bindings and workspace variables')
    const bindingSearch = bindingMenu.querySelector('input[role="combobox"]') as HTMLInputElement | null
    if (!bindingSearch) throw new Error('expected binding command menu search input')
    let editorFocusCount = 0
    const origFocus = editor.focus.bind(editor)
    editor.focus = ((options?: FocusOptions) => {
      editorFocusCount += 1
      return origFocus(options)
    }) as typeof editor.focus
    await act(async () => {
      bindingSearch.focus()
      Simulate.keyDown(bindingSearch, { key: 'Escape' })
      await waitForFrames(dom.window as unknown as Window, 3)
    })
    if (dom.window.document.querySelector('section[aria-label="Chat variable commands"]')) {
      throw new Error('expected Escape to close the binding command menu without re-opening trigger')
    }
    if (editorFocusCount < 1) {
      throw new Error('expected cancelling the command menu to return focus to the chat composer')
    }

    await act(async () => {
      editor.textContent = ''
      Simulate.input(editor)
      await waitForFrames(dom.window as unknown as Window, 2)
    })
    editorFocusCount = 0
    await act(async () => {
      slashButton.click()
      await waitForFrames(dom.window as unknown as Window, 2)
    })
    const slashOption = dom.window.document.querySelector<HTMLButtonElement>('[data-kg-inline-command-item-id="canvas-drawing-slash"]')
    if (!slashOption) throw new Error('expected /canvas.project command option in slash menu')
    await act(async () => {
      slashOption.click()
      await waitForFrames(dom.window as unknown as Window, 3)
    })
    if (dom.window.document.querySelector('section[aria-label="Chat slash commands"]')) {
      throw new Error('expected selecting /canvas.project to keep slash menu closed without focus-restore re-trigger')
    }
    if (editorFocusCount < 1 || String(commandProxy.value) !== '/canvas.project ') {
      throw new Error(`expected /canvas.project replacement to focus composer with updated draft, got ${JSON.stringify(commandProxy.value)}`)
    }
    if (submissions !== 0) throw new Error('invocation controls must edit the draft without submitting it')
  } finally {
    await unmountReactRoot(root, { window: dom.window as unknown as Window })
    container.remove()
    restore()
  }
}
