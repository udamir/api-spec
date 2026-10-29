import { isDiffAdd, isDiffRemove, isDiffReplace, type Diff } from '@netcracker/qubership-apihub-api-diff'
import { aggregateDiffsWithRollup } from '@netcracker/qubership-apihub-api-diff'
import { aggregatedDiffsMetaKey, diffsMetaKey } from './diff'
import type { Json } from './openapi'

export type ParamLocation = 'path' | 'query' | 'header' | 'cookie'
export const PARAM_LOCATIONS: ParamLocation[] = ['path', 'query', 'header', 'cookie']

const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null

export const metaOf = (v: unknown): Json | undefined => (isObj(v) ? (v[diffsMetaKey as any] as Json | undefined) : undefined)

/** Diff of the whole value at `key` of a container (an added or removed response, media type, parameter, ...). */
export function wholeDiff(container: unknown, key: PropertyKey): Diff | undefined {
  const d = metaOf(container)?.[key as any] as Diff | undefined
  return d && (isDiffAdd(d) || isDiffRemove(d)) ? d : undefined
}

/**
 * Parameter `required` as a diff of the synthetic schema's `required` array (upstream apispec-view
 * Parameters.tsx): became required → name added, became optional → name removed.
 */
function requiredItemDiff(diff: Diff | undefined, name: string): Diff | undefined {
  if (!diff) return undefined
  const before = (isDiffRemove(diff) || isDiffReplace(diff)) && diff.beforeValue === true
  const after = (isDiffAdd(diff) || isDiffReplace(diff)) && diff.afterValue === true
  if (before === after) return undefined
  const { type, scope, description } = diff
  return after
    ? ({ type, scope, description, action: 'add', afterValue: name, afterDeclarationPaths: 'afterDeclarationPaths' in diff ? diff.afterDeclarationPaths : [] } as Diff)
    : ({ type, scope, description, action: 'remove', beforeValue: name, beforeDeclarationPaths: 'beforeDeclarationPaths' in diff ? diff.beforeDeclarationPaths : [] } as Diff)
}

/**
 * Parameters of one location as an object schema (one property per parameter), the shape the JSON Schema viewer
 * renders as a flat list. In diff mode the parameter-level diff meta is moved onto the synthetic schema.
 */
export function paramsToSchema(params: unknown, location: ParamLocation, withDiffs: boolean): Json | undefined {
  if (!Array.isArray(params)) return undefined
  const arrayMeta = withDiffs ? metaOf(params) : undefined
  const schema: Json = { type: 'object', properties: {}, required: [] as string[] }
  const propsMeta: Json = {}
  const requiredMeta: Json = {}
  const indexed = params.map((p, i) => [p, i] as const).filter(([p]) => isObj(p) && p.in === location)
  indexed.sort(([a], [b]) => Number(!!b.required) - Number(!!a.required) || String(a.name).localeCompare(String(b.name)))
  for (const [p, i] of indexed) {
    const name = String(p.name)
    const pSchema: Json = isObj(p.schema) ? p.schema : isObj(p.content) ? (Object.values(p.content)[0] as Json)?.schema ?? {} : {}
    const examples = [
      ...(p.example !== undefined ? [p.example] : []),
      ...(isObj(p.examples) ? Object.values(p.examples).map((e: any) => e?.value).filter((v) => v !== undefined) : []),
      ...(Array.isArray(pSchema.examples) ? pSchema.examples : []),
    ]
    const prop: Json = {
      ...pSchema,
      ...(p.description || pSchema.description ? { description: p.description || pSchema.description } : {}),
      ...(examples.length ? { examples } : {}),
      ...(p.deprecated !== undefined ? { deprecated: p.deprecated } : {}),
    }
    if (withDiffs) {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { required: requiredDiff, name: _name, in: _in, schema: _schema, ...rest } = metaOf(p) ?? {}
      const own = { ...rest, ...(metaOf(pSchema) ?? {}) }
      prop[diffsMetaKey as any] = Object.keys(own).length ? own : undefined
      const whole = arrayMeta?.[i]
      if (whole) propsMeta[name] = whole
      const rd = requiredItemDiff(requiredDiff as Diff | undefined, name)
      if (rd) requiredMeta[schema.required.length] = rd
      if (p.required || rd) schema.required.push(name)
    } else if (p.required) schema.required.push(name)
    schema.properties[name] = prop
  }
  if (!indexed.length) return undefined
  if (withDiffs) {
    if (Object.keys(propsMeta).length) schema.properties[diffsMetaKey as any] = propsMeta
    if (Object.keys(requiredMeta).length) schema.required[diffsMetaKey as any] = requiredMeta
    aggregateDiffsWithRollup(schema, diffsMetaKey, aggregatedDiffsMetaKey)
  }
  return schema
}

/** Response headers as an object schema. */
export function headersToSchema(headers: unknown, withDiffs: boolean): Json | undefined {
  if (!isObj(headers)) return undefined
  const names = Object.keys(headers)
  if (!names.length) return undefined
  const schema: Json = { type: 'object', properties: {}, required: [] as string[] }
  for (const name of names) {
    const h = headers[name] as Json
    if (!isObj(h)) continue
    schema.properties[name] = { ...(isObj(h.schema) ? h.schema : {}), ...(h.description ? { description: h.description } : {}) }
    if (h.required) schema.required.push(name)
  }
  if (withDiffs) {
    const m = metaOf(headers)
    if (m) schema.properties[diffsMetaKey as any] = m
    aggregateDiffsWithRollup(schema, diffsMetaKey, aggregatedDiffsMetaKey)
  }
  return schema
}

export function hasParams(op: Json, location: ParamLocation): boolean {
  return Array.isArray(op.parameters) && op.parameters.some((p: Json) => isObj(p) && p.in === location)
}

/** Request/response content entries: [mediaType, mediaTypeObject]. */
export function contentEntries(content: unknown): [string, Json][] {
  return isObj(content) ? (Object.entries(content).filter(([, v]) => isObj(v)) as [string, Json][]) : []
}

export function exampleOf(media: Json): unknown {
  if (media.example !== undefined) return media.example
  if (isObj(media.examples)) {
    const first = Object.values(media.examples)[0] as Json | undefined
    return first?.value
  }
  return undefined
}
