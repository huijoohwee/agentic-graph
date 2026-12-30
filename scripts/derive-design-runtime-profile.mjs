// Writes the token values that grph-shared/src/ui/fontStacks.js reads, from the two copied Design System profiles,
// and records their hash. It needs no installed packages, so an automatic version update can run it right after copying.
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { deriveDesignRuntimeProfile } from '../grph-shared/src/ui/fontStacks.js'

const file = name => new URL(`../grph-shared/src/ui/${name}`, import.meta.url)
const read = name => JSON.parse(readFileSync(file(name), 'utf8'))
const runtime = JSON.stringify(deriveDesignRuntimeProfile([read('graph-profile.json'), read('shared-ui-profile.json')])) + '\n'
const pin = read('graph-profile.pin.json')
pin.profile.runtimeSha256 = `sha256:${createHash('sha256').update(runtime).digest('hex')}`
writeFileSync(file('design-runtime-profile.json'), runtime)
writeFileSync(file('graph-profile.pin.json'), JSON.stringify(pin, null, 2) + '\n')
