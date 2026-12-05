// Spectral-shaped `IDocument` views for rule functions.

import {
  getProp,
  hasOwn,
  isObjectLike,
  type DocumentView,
  type Format,
  type JsonPath,
  type ParsedDocument,
} from "@aspec/lint-core"

export interface ViewOptions {
  readonly formats?: ReadonlySet<Format> | null | undefined
  /** Path of the objects `trapAccess` receives (an associated item); otherwise looked up by identity in `data`. */
  readonly path?: JsonPath
}

/** Object → path, for objects of a document's data, built on first use. */
const pathIndex = (data: unknown): WeakMap<object, JsonPath> => {
  const index = new WeakMap<object, JsonPath>()
  const visit = (value: unknown, path: JsonPath): void => {
    if (!isObjectLike(value) || index.has(value)) return
    index.set(value, path)
    for (const key of Object.keys(value)) visit(getProp(value, key), [...path, key])
  }
  visit(data, [])
  return index
}

/** Own keys in source order first, then any other own keys; a Proxy so that `Object.keys` follows it. */
const ordered = <T extends object>(obj: T, order: readonly string[]): T => {
  const present = order.filter((key) => hasOwn(obj, key))
  const known = new Set(present)
  const keys = [...present, ...Reflect.ownKeys(obj).filter((key) => typeof key !== "string" || !known.has(key))]
  return new Proxy(obj, { ownKeys: () => keys })
}

export const documentView = (document: ParsedDocument, options: ViewOptions = {}): DocumentView => {
  let index: WeakMap<object, JsonPath> | undefined
  const pathOf = (obj: object): JsonPath | undefined => {
    if (options.path !== undefined) return options.path
    index ??= pathIndex(document.data)
    return index.get(obj)
  }
  return {
    source: document.source,
    data: document.data,
    diagnostics: document.diagnostics,
    parserResult: { data: document.data, diagnostics: document.diagnostics },
    ...(options.formats === undefined ? {} : { formats: options.formats }),
    getRangeForJsonPath: (path, closest) => document.locate(path, closest === true)?.range,
    trapAccess: <T extends object>(obj: T): T => {
      const path = pathOf(obj)
      const order = path === undefined ? undefined : document.keyOrder?.(path)
      return order === undefined ? obj : ordered(obj, order)
    },
  }
}
