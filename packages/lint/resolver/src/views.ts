// Spectral-shaped `IDocument` views for rule functions.

import {
  hasOwn,
  isObjectLike,
  type DocumentView,
  type Format,
  type JsonPath,
  type ParsedDocument,
} from "@api-spec/lint-core"
import { syncCrawl, type CrawlContext } from "json-crawl"

export interface ViewOptions {
  readonly formats?: ReadonlySet<Format> | null | undefined
  /** Path of the objects `trapAccess` receives (an associated item); otherwise looked up by identity in `data`. */
  readonly path?: JsonPath
}

const DONE = { done: true }

/** Object → path, for objects of a document's data, built on first use. */
export const pathIndex = (data: unknown): WeakMap<object, JsonPath> => {
  const index = new WeakMap<object, JsonPath>()
  // json-crawl with one reused context (D-12): paths are built only for objects met for the first time
  syncCrawl(
    data,
    (ctx: CrawlContext<{}>) => {
      const value = ctx.value
      if (!isObjectLike(value)) return undefined
      if (index.has(value)) return DONE
      // `Object.keys` strings, array indexes included (json-crawl's paths hold numbers for indexes)
      index.set(value, ctx.path.map(String))
      return undefined
    },
    { reuseContext: true },
  )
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
