// Where a Spectral rule's function comes from, so the TypeScript `convert --emit ts` writes can call it: one of
// Spectral's core functions (`spectralKernel(name, …)`), or an export of a module the ruleset loaded (its
// `functionsDir`, or a module a JavaScript or TypeScript ruleset imports), found among the modules loaded in this
// process by identity and imported from there. A function no loaded module exports (a closure built inside a ruleset)
// has no source to import.

import { createRequire } from "node:module"
import { fileURLToPath } from "node:url"
import { coreFunctions } from "@api-spec/lint-functions"

/** How the generated module reaches a function. */
export type Provenance =
  | { readonly kind: "core"; readonly name: string }
  /** An ES module's named or default export (`import { name } from "file"`). */
  | { readonly kind: "named"; readonly file: string; readonly name: string }
  /** A CommonJS module: its `module.exports` (`member` undefined) or a member of it (`import module from "file"`). */
  | { readonly kind: "commonjs"; readonly file: string; readonly member: string | undefined }

const CORE = new Map<unknown, string>(Object.entries(coreFunctions).map(([name, fn]) => [fn, name]))

/** True for an ES module namespace (`require(esm)` caches the namespace as the module's exports). */
const isNamespace = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && Object.prototype.toString.call(value) === "[object Module]"

const memberOf = (exports: object, fn: unknown): string | undefined =>
  Object.keys(exports).find((key) => {
    try {
      return Reflect.get(exports, key) === fn
    } catch {
      return false
    }
  })

/** The export of one loaded module that is the function, if any. */
const exportOf = (file: string, exports: unknown, fn: unknown): Provenance | undefined => {
  if (exports === fn) return { kind: "commonjs", file, member: undefined }
  if (typeof exports !== "object" || exports === null) return undefined
  const member = memberOf(exports, fn)
  if (member === undefined) return undefined
  return isNamespace(exports) ? { kind: "named", file, name: member } : { kind: "commonjs", file, member }
}

/** The ES modules of rulesets the module hook loaded (`@api-spec/lint-compat`'s registry), with their namespaces. */
const SCOPE_MODULES = Symbol.for("@api-spec/lint-compat.scope-modules")
const namespaces = new Map<string, unknown>()
const indexed = new Set<string>()

/**
 * Reads the namespaces of the ES modules the module hook loaded for rulesets since the last call (each module is
 * imported again, which gives its loaded instance): an ES module a TypeScript ruleset imports is in no `require` cache.
 */
export const indexScopeModules = async (): Promise<void> => {
  const urls: unknown = Reflect.get(globalThis, SCOPE_MODULES)
  if (!(urls instanceof Set)) return
  for (const url of urls) {
    if (typeof url !== "string" || indexed.has(url)) continue
    indexed.add(url)
    namespaces.set(fileURLToPath(url), await import(url).catch(() => undefined))
  }
}

/** The modules loaded in this process (CommonJS, ES modules loaded with `require` or by the hook), by file. */
const loadedModules = (): Iterable<[string, unknown]> => {
  const cache = createRequire(import.meta.url).cache
  return [...Object.entries(cache).map(([file, module]): [string, unknown] => [file, module?.exports]), ...namespaces]
}

/** Where a function comes from; undefined when no loaded module exports it. */
export const provenanceOf = (fn: unknown): Provenance | undefined => {
  const core = CORE.get(fn)
  if (core !== undefined) return { kind: "core", name: core }
  for (const [file, exports] of loadedModules()) {
    const found = exportOf(file, exports, fn)
    if (found !== undefined) return found
  }
  return undefined
}

/** True for an `async` function: its results arrive after the walk, which a hosted visitor cannot report. */
export const isAsyncFunction = (fn: unknown): boolean =>
  typeof fn === "function" && fn.constructor.name === "AsyncFunction"
