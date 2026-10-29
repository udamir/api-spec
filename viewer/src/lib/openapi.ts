import { denormalize, normalize, type NormalizeOptions } from '@netcracker/qubership-apihub-api-unifier'

export const HTTP_METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'] as const
export type HttpMethod = (typeof HTTP_METHODS)[number]

export type Json = Record<string, any>

export interface OpenApiDoc extends Json {
  openapi: string
  info: { title?: string; version?: string; description?: string; summary?: string }
  tags?: { name: string; description?: string }[]
  paths?: Record<string, Json>
  components?: Json
}

export interface OperationRef {
  /** "GET /api/v1/users/{id}" */
  key: string
  /** route key with template parameter names erased, used to match operations across versions */
  routeKey: string
  method: HttpMethod
  path: string
  operationId?: string
  summary?: string
  deprecated: boolean
  tags: string[]
}

const SYNTHETIC_TITLE_FLAG = Symbol('synthetic-title')

/** The normalization the apihub OpenAPI viewer runs before rendering and comparing (getMergedDocument.ts upstream). */
export const NORMALIZE_OPTIONS: NormalizeOptions = {
  validate: true,
  liftCombiners: true,
  syntheticTitleFlag: SYNTHETIC_TITLE_FLAG,
  unify: true,
  allowNotValidSyntheticChanges: true,
}

export const opKey = (method: string, path: string) => `${method.toUpperCase()} ${path}`
export const routeKeyOf = (method: string, path: string) => `${method.toUpperCase()} ${path.replace(/\{[^}]*\}/g, '{}')}`

export function listOperations(doc: OpenApiDoc): OperationRef[] {
  const out: OperationRef[] = []
  for (const [path, item] of Object.entries(doc.paths ?? {})) {
    for (const method of HTTP_METHODS) {
      const op = item?.[method]
      if (!op) continue
      out.push({
        key: opKey(method, path),
        routeKey: routeKeyOf(method, path),
        method,
        path,
        operationId: op.operationId,
        summary: op.summary,
        deprecated: !!op.deprecated,
        tags: Array.isArray(op.tags) && op.tags.length ? op.tags : ['default'],
      })
    }
  }
  return out
}

/**
 * A document that holds one operation (and its path-level parameters) with the source's components, the unit the
 * apihub viewer resolves and compares: references resolve against `source`, so only the reachable part is walked.
 */
export function singleOperationDoc(doc: OpenApiDoc, path: string, method: HttpMethod): OpenApiDoc {
  const item = doc.paths?.[path] ?? {}
  const { components } = doc
  return {
    openapi: doc.openapi,
    info: doc.info,
    ...(doc.servers ? { servers: doc.servers } : {}),
    ...(doc.security ? { security: doc.security } : {}),
    paths: { [path]: { ...(item.parameters ? { parameters: item.parameters } : {}), [method]: item[method] } },
    ...(components?.securitySchemes ? { components: { securitySchemes: components.securitySchemes } } : {}),
  }
}

const resolvedCache = new WeakMap<OpenApiDoc, Map<string, Json>>()

/** The operation dereferenced and unified for the viewer (cached per document). */
export function resolvedOperation(doc: OpenApiDoc, path: string, method: HttpMethod): Json | undefined {
  let cache = resolvedCache.get(doc)
  if (!cache) resolvedCache.set(doc, (cache = new Map()))
  const key = opKey(method, path)
  const hit = cache.get(key)
  if (hit) return hit
  const normalized = normalize(singleOperationDoc(doc, path, method), { source: doc, ...NORMALIZE_OPTIONS })
  const resolved = denormalize(normalized, NORMALIZE_OPTIONS) as OpenApiDoc
  const op = resolved.paths?.[path]?.[method] as Json | undefined
  if (op) cache.set(key, op)
  return op
}

export const METHOD_ORDER: Record<string, number> = Object.fromEntries(HTTP_METHODS.map((m, i) => [m, i]))

export function compareOps(a: OperationRef, b: OperationRef): number {
  if (a.path !== b.path) return a.path < b.path ? -1 : 1
  return METHOD_ORDER[a.method]! - METHOD_ORDER[b.method]!
}
