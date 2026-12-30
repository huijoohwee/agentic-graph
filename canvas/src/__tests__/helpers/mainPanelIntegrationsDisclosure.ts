import { act } from 'react'

export async function assertIntegrationsDisclosure(
  container: Element,
  getActions: () => { collapseAll?: () => void; expandAll?: () => void; allCollapsed?: boolean } | undefined,
) {
  const toggle = (name: string) => [...container.querySelectorAll<HTMLButtonElement>('button.agentic-panel-section-toggle')]
    .find(button => button.textContent?.trim().startsWith(name))
  await act(async () => { getActions()?.collapseAll?.() })
  for (const name of ['OpenAI-compatible audio', 'Trading ticker fixture', 'Chat']) {
    if (toggle(name)?.getAttribute('aria-expanded') !== 'false') throw new Error(`expected ${name} to collapse`)
  }
  if (toggle('Chat')?.closest('.agentic-panel-section')?.getAttribute('data-agentic-flush-top') !== 'false') {
    throw new Error('expected a shared separator before the first settings section')
  }
  if (!getActions()?.allCollapsed) throw new Error('expected the Integrations bulk action to reflect all sections')
  await act(async () => { getActions()?.expandAll?.() })
  if (toggle('OpenAI-compatible audio')?.getAttribute('aria-expanded') !== 'true') throw new Error('expected audio to expand')
}

export async function assertCommerceDisclosure(container: Element, getActions: () => { collapseAll?: () => void; expandAll?: () => void; allCollapsed?: boolean } | undefined) {
    const toggles = () => Array.from(container.querySelectorAll('button.agentic-panel-section-toggle'))
    for (const title of ['Overview', 'Pay / transfer rehearsal', 'Payments', 'Developer']) {
      if (!toggles().some(el => el.textContent === title)) throw new Error('Missing Commerce section ' + title)
    }
    if (!container.querySelector('.agentic-ktv-row')) throw new Error('Expected shared Commerce rows')
    await act(async () => getActions()?.collapseAll?.())
    if (!getActions()?.allCollapsed || toggles().some(el => el.getAttribute('aria-expanded') !== 'false')) {
      throw new Error('Collapse All missed a Commerce section')
    }
    await act(async () => getActions()?.expandAll?.())
    if (getActions()?.allCollapsed || toggles().some(el => el.getAttribute('aria-expanded') !== 'true')) {
      throw new Error('Expand All missed a Commerce section')
    }
}
