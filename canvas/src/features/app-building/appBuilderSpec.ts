import yaml from 'js-yaml'
import { AppBuilderRequestError, appTitleFromBrief } from './appBuilderTypes'

export type AppBuilderFieldType = 'text' | 'date' | 'number' | 'boolean' | 'choice'
export type AppBuilderField = Readonly<{
  key: string
  label: string
  type: AppBuilderFieldType
  required: boolean
  options?: readonly string[]
}>
export type AppBuilderSpec = Readonly<{
  title: string
  entityName: string
  fields: readonly AppBuilderField[]
  authentication: 'device-local'
  database: 'indexeddb'
  backend: 'local-worker'
}>

const keyPattern = /^[a-z][a-z0-9]{0,23}$/u
const fieldTypes = new Set<AppBuilderFieldType>(['text', 'date', 'number', 'boolean', 'choice'])
const plainObject = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value))
const boundedText = (value: unknown, name: string, limit: number): string => {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > limit || /[\u0000-\u001f\u007f]/u.test(value)) {
    throw new AppBuilderRequestError('input-invalid', `${name} must be non-empty plain text within ${limit} characters.`)
  }
  return value.trim()
}

function readFields(value: unknown): readonly AppBuilderField[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 6) {
    throw new AppBuilderRequestError('input-invalid', 'The app schema needs one to six typed fields.')
  }
  const seen = new Set<string>()
  return value.map((entry, index) => {
    if (!plainObject(entry)) throw new AppBuilderRequestError('input-invalid', `Field ${index + 1} must be an object.`)
    const key = boundedText(entry.key, `Field ${index + 1} key`, 24)
    if (!keyPattern.test(key) || seen.has(key)) throw new AppBuilderRequestError('input-invalid', `Field key ${key} is invalid or duplicated.`)
    seen.add(key)
    if (typeof entry.type !== 'string' || !fieldTypes.has(entry.type as AppBuilderFieldType)) {
      throw new AppBuilderRequestError('input-invalid', `Field ${key} has an unsupported type.`)
    }
    if (entry.required !== undefined && typeof entry.required !== 'boolean') {
      throw new AppBuilderRequestError('input-invalid', `Field ${key} required must be boolean.`)
    }
    const type = entry.type as AppBuilderFieldType
    let options: readonly string[] | undefined
    if (type === 'choice') {
      if (!Array.isArray(entry.options) || entry.options.length < 2 || entry.options.length > 8) {
        throw new AppBuilderRequestError('input-invalid', `Choice field ${key} needs two to eight options.`)
      }
      options = entry.options.map((option, optionIndex) => boundedText(option, `${key} option ${optionIndex + 1}`, 32))
      if (new Set(options.map(option => option.toLocaleLowerCase())).size !== options.length) {
        throw new AppBuilderRequestError('input-invalid', `Choice field ${key} contains duplicate options.`)
      }
    } else if (entry.options !== undefined) {
      throw new AppBuilderRequestError('input-invalid', `Only choice fields may declare options (${key}).`)
    }
    return Object.freeze({ key, label: boundedText(entry.label, `${key} label`, 48), type,
      required: entry.required === true, ...(options ? { options } : {}) })
  })
}

function appSpecObject(value: unknown, brief: string): AppBuilderSpec {
  if (!plainObject(value)) throw new AppBuilderRequestError('input-invalid', 'The app spec must be a YAML object.')
  const allowed = new Set(['schema', 'title', 'entity', 'authentication', 'database', 'backend'])
  if (Object.keys(value).some(key => !allowed.has(key))) throw new AppBuilderRequestError('input-invalid', 'The app spec contains an unsupported property.')
  if (value.schema !== 'agentic-graph/app-builder-spec/v1') throw new AppBuilderRequestError('input-invalid', 'The app spec schema version is missing or unsupported.')
  if (value.authentication !== undefined && value.authentication !== 'device-local') {
    throw new AppBuilderRequestError('input-invalid', 'Only device-local profile authentication is supported in this offline builder.')
  }
  if (value.database !== undefined && value.database !== 'indexeddb') {
    throw new AppBuilderRequestError('input-invalid', 'Only the browser device-local IndexedDB store is supported.')
  }
  if (value.backend !== undefined && value.backend !== 'local-worker') {
    throw new AppBuilderRequestError('input-invalid', 'Only the bounded local worker backend is supported.')
  }
  if (!plainObject(value.entity) || Object.keys(value.entity).some(key => !['name', 'fields'].includes(key))) {
    throw new AppBuilderRequestError('input-invalid', 'The app spec needs one entity with a name and fields.')
  }
  return Object.freeze({
    title: boundedText(value.title ?? appTitleFromBrief(brief), 'App title', 64),
    entityName: boundedText(value.entity.name, 'Entity name', 48),
    fields: readFields(value.entity.fields),
    authentication: 'device-local', database: 'indexeddb', backend: 'local-worker',
  })
}

export function parseAppBuilderSpec(brief: string): AppBuilderSpec {
  const match = String(brief || '').match(/(?:^|\n)```app-spec\s*\r?\n([\s\S]*?)\r?\n```/u)
  if (!match) {
    return Object.freeze({ title: appTitleFromBrief(brief), entityName: 'Item', authentication: 'device-local',
      database: 'indexeddb', backend: 'local-worker', fields: Object.freeze([
        Object.freeze({ key: 'name', label: 'Name', type: 'text' as const, required: true }),
        Object.freeze({ key: 'notes', label: 'Notes', type: 'text' as const, required: false }),
      ]) })
  }
  let parsed: unknown
  if (/(^|[\s:,[{])(?:&|\*)[A-Za-z0-9_-]+/mu.test(match[1])) {
    throw new AppBuilderRequestError('input-invalid', 'The app spec YAML is invalid or contains aliases.')
  }
  try { parsed = yaml.load(match[1]) }
  catch { throw new AppBuilderRequestError('input-invalid', 'The app spec YAML is invalid or contains aliases.') }
  return appSpecObject(parsed, brief)
}
