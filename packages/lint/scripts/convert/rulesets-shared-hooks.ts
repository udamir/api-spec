// Module hooks that let the converters execute third-party rulesets and their test files in place, from the
// corpus clone, without installing anything: TypeScript sources are type-stripped, extensionless relative
// imports get Node's CommonJS extension search, bare imports the clone cannot resolve fall back to the
// fast-lint workspace's installed packages (or to an alias inside the clone), and chosen modules (the
// upstream test helpers, missing logging packages) are replaced by virtual shims.

import { existsSync, readFileSync } from "node:fs"
import { createRequire, registerHooks } from "node:module"
import { join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

import { CORPUS, ROOT } from "./rulesets-shared-oracle.ts"

const SHIM = "fastlint-shim:"
const REGISTRY = "__fastLintShims"

export interface Shim {
  /** "commonjs": `module.exports` is the value; "module": the value's own properties become named exports. */
  readonly format: "commonjs" | "module"
  readonly value: unknown
  /** For "module": the default export is the value itself (a CommonJS package imported by name from ESM). */
  readonly defaultIsValue?: boolean
}

export interface HookConfig {
  /** Bare specifier → absolute file, for packages that exist only inside the corpus clone. */
  readonly aliases?: Readonly<Record<string, string>>
  /** Bare specifier or absolute file path (without extension) → shim. */
  readonly shims?: Readonly<Record<string, Shim>>
}

const PARENTS = [
  join(ROOT, "package.json"),
  join(ROOT, "../../node_modules/.pnpm/node_modules/fast-lint-fallback.js"),
].map((file) => createRequire(file))
const CORPUS_URL = pathToFileURL(CORPUS).href
const EXTENSIONS = [".ts", ".js", ".json", "/index.ts", "/index.js"]

interface Transformer {
  transformSync(file: string, source: string, options: Record<string, unknown>): { code: string; errors: unknown[] }
}

/**
 * TypeScript → JavaScript with oxc (rolldown, installed with vite-plus): unlike Node's type stripping it elides
 * imports used only as types, as ts-jest and tsup do for these sources.
 */
const transformer = (): Transformer => {
  const rolldown = createRequire(join(ROOT, "../../node_modules/.pnpm/node_modules/rolldown/package.json"))
  return rolldown("./dist/experimental-index.mjs") as Transformer
}

const transpile = (file: string): string => {
  const out = transformer().transformSync(file, readFileSync(file, "utf8"), {
    lang: "ts",
    sourceType: "module",
    tsconfig: false,
  })
  if (out.errors.length > 0) throw new Error(`cannot transpile ${file}: ${JSON.stringify(out.errors[0])}`)
  return out.code
}

const shimRegistry = (): Record<string, Shim> => {
  const holder = globalThis as unknown as Record<string, Record<string, Shim> | undefined>
  holder[REGISTRY] ??= {}
  return holder[REGISTRY]
}

const withoutExtension = (file: string): string => file.replace(/\.(ts|js|cjs|mjs)$/, "")

const isRelative = (specifier: string): boolean => specifier.startsWith("./") || specifier.startsWith("../")

const relativeTarget = (specifier: string, parentURL: string | undefined): string | undefined => {
  if (!isRelative(specifier) || parentURL?.startsWith("file:") !== true) return undefined
  return fileURLToPath(new URL(specifier, parentURL))
}

/** Node's CommonJS extension search, for ESM-loaded TypeScript that imports `./x` meaning `./x.ts`. */
const searchExtensions = (file: string): string | undefined => {
  if (existsSync(file) && !file.endsWith("/")) return undefined
  const found = EXTENSIONS.map((ext) => file + ext).find((candidate) => existsSync(candidate))
  return found === undefined ? undefined : pathToFileURL(found).href
}

let reentrant = false

/** A bare import the clone cannot resolve, resolved from the fast-lint workspace (its hoisted packages first). */
const fallback = (specifier: string): string | undefined => {
  for (const parent of PARENTS) {
    reentrant = true
    try {
      return pathToFileURL(parent.resolve(specifier)).href
    } catch {
      // try the next parent
    } finally {
      reentrant = false
    }
  }
  return undefined
}

const prelude = (source: string): string => {
  const lines: string[] = []
  if (/\b__dirname\b/.test(source)) lines.push("const __dirname = import.meta.dirname;")
  if (/\b__filename\b/.test(source)) lines.push("const __filename = import.meta.filename;")
  if (/\brequire\s*\(/.test(source)) {
    lines.push('import { createRequire as __fastLintRequire } from "node:module";')
    lines.push("const require = __fastLintRequire(import.meta.url);")
  }
  return lines.join(" ")
}

const shimSource = (id: string, shim: Shim): string => {
  const access = `globalThis.${REGISTRY}[${JSON.stringify(id)}].value`
  if (shim.format === "commonjs") return `module.exports = ${access};`
  const names = Object.keys(shim.value as object).filter((name) => name !== "default")
  const named = names.map((name) => `export const ${name} = __v[${JSON.stringify(name)}];`)
  const fallbackDefault = shim.defaultIsValue === true ? "__v" : "__v.default"
  return [`const __v = ${access};`, `export default ${fallbackDefault};`, ...named].join("\n")
}

/** A relative import: a shim registered for the file, or the file found by extension search. */
const localTarget = (target: string, registry: Record<string, Shim>): string | undefined => {
  const key = withoutExtension(target)
  return registry[key] === undefined ? searchExtensions(target) : SHIM + key
}

export const installHooks = (config: HookConfig): void => {
  const registry = shimRegistry()
  for (const [key, shim] of Object.entries(config.shims ?? {})) registry[key] = shim
  const aliases = config.aliases ?? {}
  registerHooks({
    resolve(specifier, context, next) {
      if (reentrant) return next(specifier, context)
      if (registry[specifier] !== undefined) return { url: SHIM + specifier, shortCircuit: true }
      const alias = aliases[specifier]
      if (alias !== undefined) return { url: pathToFileURL(alias).href, shortCircuit: true }
      const target = relativeTarget(specifier, context.parentURL)
      if (target !== undefined) {
        const url = localTarget(target, registry)
        return url === undefined ? next(specifier, context) : { url, shortCircuit: true }
      }
      if (specifier.startsWith("node:") || specifier.startsWith("file:")) return next(specifier, context)
      try {
        return next(specifier, context)
      } catch (error) {
        const url = fallback(specifier)
        if (url === undefined) throw error
        return { url, shortCircuit: true }
      }
    },
    load(url, context, next) {
      if (url.startsWith(SHIM)) {
        const id = url.slice(SHIM.length)
        const shim = registry[id]
        if (shim === undefined) throw new Error(`no shim ${id}`)
        return { format: shim.format, source: shimSource(id, shim), shortCircuit: true }
      }
      const file = url.replace(/\?.*$/, "")
      if (file.startsWith(CORPUS_URL) && file.endsWith(".ts") && !file.includes("/node_modules/")) {
        const source = transpile(fileURLToPath(file))
        return { format: "module", source: `${prelude(source)}${source}`, shortCircuit: true }
      }
      return next(url, context)
    },
  })
}

/** Adds or replaces shims after `installHooks` (for values that need modules loaded through the hooks). */
export const registerShim = (key: string, shim: Shim): void => {
  shimRegistry()[key] = shim
}

/** Set while Spectral lints, so that a missing package fails only when a rule calls it. */
export const lintState = { active: false, touched: new Set<string>() }

/**
 * A package that is not installed: it loads, calls at load time return the stub itself, and a call made while
 * Spectral lints records the package in `lintState.touched` and throws.
 */
export const missingPackage = (name: string): Shim => {
  const stub: unknown = new Proxy(() => undefined, {
    get: (_, key) => (key === "__esModule" || typeof key === "symbol" ? undefined : stub),
    apply: () => {
      if (!lintState.active) return stub
      lintState.touched.add(name)
      throw new Error(`npm package "${name}" is not installed`)
    },
  })
  return { format: "commonjs", value: stub }
}

/**
 * A CommonJS package of the workspace exposed to ESM with every property as a named export, as ts-jest's
 * CommonJS output sees it (`import { isEmpty } from "lodash"`, which Node's ESM loader cannot detect).
 */
export const commonJsInterop = (name: string): Shim => {
  for (const parent of PARENTS) {
    try {
      return { format: "module", value: parent(name) as unknown, defaultIsValue: true }
    } catch {
      // try the next parent
    }
  }
  throw new Error(`${name} is not installed in the workspace`)
}
