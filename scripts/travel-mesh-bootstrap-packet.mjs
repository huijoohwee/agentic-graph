// Build the value-free bootstrap packet from a private env file: node scripts/travel-mesh-bootstrap-packet.mjs --env=<file> --output=<file>
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs, parseEnv } from 'node:util'
import YAML from 'yaml'
import { BOOTSTRAP_PACKET_SCHEMA, normalizeBootstrapPacket } from './travel-mesh-bootstrap-authorization.mjs'
import { PROTECTED_SECRET_NAMES, PROTECTED_VARIABLE_NAMES, digest, repoRoot, validateBootstrapProtectedConfiguration } from './travel-mesh-release-plan.mjs'

const VARIABLES = PROTECTED_VARIABLE_NAMES.filter(name => !['TRAVEL_MESH_BOOTSTRAP_RECEIPT_JSON', 'TRAVEL_MESH_RELEASE_ENABLED'].includes(name))
// Values written directly in the plan step are authoritative; the owner supplies only the rest.
export const workflowValues = () => {
  const steps = YAML.parse(fs.readFileSync(path.resolve(repoRoot, '.github/workflows/travel-mesh-bootstrap.yml'), 'utf8')).jobs.bootstrap.steps
  return Object.fromEntries(Object.entries(steps.find(step => step.if === "inputs.mode == 'plan'" && step.env).env)
    .filter(([, value]) => !String(value).includes('${{')))
}
export const createBootstrapPacket = (supplied, { now = new Date(), validDays = 7 } = {}) => {
  const environment = { ...supplied, ...workflowValues() }
  const missing = [...VARIABLES, ...PROTECTED_SECRET_NAMES].filter(name => !String(environment[name] ?? '').trim())
  if (missing.length) throw new Error(`bootstrap inputs are missing: ${missing.join(', ')}`)
  validateBootstrapProtectedConfiguration(environment)
  const digests = names => names.map(name => ({ name, valueDigest: digest(environment[name]) }))
  return normalizeBootstrapPacket({ schema: BOOTSTRAP_PACKET_SCHEMA, accountId: environment.CLOUDFLARE_ACCOUNT_ID, zoneId: environment.TRAVEL_PUBLIC_ZONE_ID,
    issuedAt: now.toISOString(), expiresAt: new Date(now.getTime() + validDays * 86_400_000).toISOString(),
    variables: digests(VARIABLES), secrets: digests(PROTECTED_SECRET_NAMES) })
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values } = parseArgs({ options: { env: { type: 'string' }, output: { type: 'string' } } })
    if (!values.env || !values.output) throw new Error('--env and --output are required')
    const packet = createBootstrapPacket(parseEnv(fs.readFileSync(values.env, 'utf8')))
    fs.writeFileSync(values.output, `${JSON.stringify(packet)}\n`, { mode: 0o600 })
    process.stdout.write(`packet written: ${packet.variables.length} variables, ${packet.secrets.length} secrets, expires ${packet.expiresAt}\n`)
  } catch (error) { process.stderr.write(`${error.message}\n`); process.exitCode = 1 }
}
