// Cloudflare Pages ignores the rest of _redirects and _headers once a limit is
// reached, without failing the deployment. Stop the build before that happens.
export const PAGES_RULE_LIMIT = 100

const ruleLines = text => text.split(/\r?\n/u).filter(line => line.startsWith('/') || line.startsWith('http'))

export const isWildcardRedirect = line => /\*|\/:[a-z]/iu.test(line.trim().split(/\s+/u, 1)[0])

// Exact rules are cheap only at the top: after the first wildcard, every rule counts.
export const countDynamicRedirects = text => {
  const rules = ruleLines(text)
  const first = rules.findIndex(isWildcardRedirect)
  return first < 0 ? 0 : rules.length - first
}

export const countHeaderRules = text => ruleLines(text).length

export const assertPagesRuleLimits = ({ redirects, headers }) => {
  for (const [file, count] of [['_redirects', countDynamicRedirects(redirects)], ['_headers', countHeaderRules(headers)]]) {
    if (count >= PAGES_RULE_LIMIT) {
      throw new Error(`${file} has ${count} rules that count towards the Cloudflare Pages limit of ${PAGES_RULE_LIMIT}; later rules would be ignored`)
    }
  }
}
