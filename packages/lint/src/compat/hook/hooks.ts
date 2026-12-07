// The module hook's `resolve` and `load` (design 04 §4.5): `@stoplight/spectral-*` and `@stoplight/types` imports
// and requires resolve to the facades, except inside Spectral's own packages; inside a ruleset's package (a scope),
// relative imports without an extension find `.ts`/`.js` files as bundlers do, and the package's own TypeScript and
// ES modules are transformed (`transformSource`). Everything else resolves and loads as Node does, so npm modules come
// from the ruleset's own location.

import { existsSync, readFileSync, statSync } from "node:fs"
import { fileURLToPath, pathToFileURL } from "node:url"
import { FACADE_SCHEME, facadeSource } from "./facades.ts"
import { FACADE_SPECIFIERS, transformSource } from "./transform.ts"

export interface HookState {
  /** Package directories of loaded rulesets (with a trailing separator). */
  readonly scopes: Set<string>
  /** The export names of each facade. */
  readonly names: Readonly<Record<string, readonly string[]>>
}

export interface ResolveContext {
  readonly parentURL?: string | undefined
}

export interface Resolved {
  readonly url: string
  readonly format?: string | null | undefined
  readonly shortCircuit?: boolean
}

export interface Loaded {
  readonly format: string | null | undefined
  readonly source?: string | ArrayBuffer | Uint8Array | undefined
  readonly shortCircuit?: boolean
}

export type NextResolve = (specifier: string, context?: ResolveContext) => Resolved
export type NextLoad<C> = (url: string, context?: C) => Loaded

const isSpectralPackage = (url: string | undefined): boolean =>
  url !== undefined && url.includes("/node_modules/@stoplight/")

const DEPENDENCY = /[\\/]node_modules[\\/]/

const fileOf = (url: string | undefined): string | undefined =>
  url?.startsWith("file:") === true ? fileURLToPath(url.replace(/[?#].*$/, "")) : undefined

/** True for a file of a ruleset package that is not an installed dependency. */
export const inScope = (file: string | undefined, state: HookState): boolean =>
  file !== undefined && !DEPENDENCY.test(file) && [...state.scopes].some((scope) => file.startsWith(scope))

const isFile = (file: string): boolean => existsSync(file) && statSync(file).isFile()

const CANDIDATES = [".ts", ".js", ".mts", ".mjs", ".cts", ".cjs", ".json", "/index.ts", "/index.js"]

/** A relative import of a scoped module that names no existing file: the file a bundler would pick. */
const searched = (specifier: string, parentURL: string | undefined, state: HookState): string | undefined => {
  const parent = fileOf(parentURL)
  if (parentURL === undefined || !inScope(parent, state) || !/^\.\.?\//.test(specifier)) return undefined
  const target = fileURLToPath(new URL(specifier, parentURL))
  if (isFile(target)) return undefined
  const typescript = target.endsWith(".js") ? [target.replace(/\.js$/, ".ts")] : []
  const found = [...typescript, ...CANDIDATES.map((suffix) => target + suffix)].find(isFile)
  return found === undefined ? undefined : pathToFileURL(found).href
}

export const resolveHook = (
  specifier: string,
  context: ResolveContext,
  next: NextResolve,
  state: HookState,
): Resolved => {
  if (FACADE_SPECIFIERS.has(specifier) && !isSpectralPackage(context.parentURL))
    return { url: `${FACADE_SCHEME}${specifier}`, shortCircuit: true }
  const url = searched(specifier, context.parentURL, state)
  return url === undefined ? next(specifier, context) : { url, shortCircuit: true }
}

const TRANSFORMED = /\.(?:[cm]?ts|m?js)$/

/**
 * The URLs of the scopes' own modules the hook loaded, in a registry on `globalThis` (in this thread; the loader thread
 * of `module.register` keeps its own): `aspec lint convert --emit ts` looks for a ruleset's functions among their
 * exports, to import each from its module.
 */
export const SCOPE_MODULES = Symbol.for("@api-spec/lint-compat.scope-modules")

const recordScopeModule = (url: string): void => {
  const urls: unknown = Reflect.get(globalThis, SCOPE_MODULES)
  if (urls instanceof Set) urls.add(url)
  else Reflect.set(globalThis, SCOPE_MODULES, new Set([url]))
}

export const loadHook = <C>(url: string, context: C, next: NextLoad<C>, state: HookState): Loaded => {
  if (url.startsWith(FACADE_SCHEME)) {
    const specifier = url.slice(FACADE_SCHEME.length)
    return { format: "module", source: facadeSource(specifier, state.names[specifier] ?? []), shortCircuit: true }
  }
  const file = fileOf(url)
  if (file === undefined || !TRANSFORMED.test(file) || !inScope(file, state)) return next(url, context)
  recordScopeModule(url)
  const transformed = transformSource(readFileSync(file, "utf8"), file)
  if (transformed.format === "commonjs" && !/\.[cm]?ts$/.test(file)) return next(url, context)
  return { format: transformed.format, source: transformed.source, shortCircuit: true }
}
