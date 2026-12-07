// Test support: the third-party rulesets run from their corpus clones, which have no node_modules. This module hook
// (registered before `@api-spec/lint-compat`'s, so it runs after it) resolves bare imports the clone cannot resolve from
// the fast-lint workspace, maps packages that exist only inside a clone, and serves stubs for packages that are not
// installed or only log. TypeScript and the `@stoplight/*` facades are left to the hook under test.

import { createRequire, registerHooks } from "node:module"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"

export const ROOT = resolve(import.meta.dirname, "../../..")
export const CORPUS = process.env["FAST_LINT_TEST_CORPUS"] ?? resolve(ROOT, "../../../fast-linter-test-corpus")

const SHIM = "fast-lint-test-shim:"
const REGISTRY = Symbol.for("@api-spec/lint-loader.test-shims")

const shims = (): Record<string, unknown> => {
  const holder = globalThis as unknown as Record<symbol, Record<string, unknown> | undefined>
  holder[REGISTRY] ??= {}
  return holder[REGISTRY]
}

const PARENTS = [
  join(ROOT, "package.json"),
  join(ROOT, "../../node_modules/.pnpm/node_modules/fast-lint-fallback.js"),
].map((file) => createRequire(file))

let reentrant = false

const fallback = (specifier: string): string | undefined => {
  for (const parent of PARENTS) {
    reentrant = true
    try {
      return pathToFileURL(parent.resolve(specifier)).href
    } catch {
      // the next parent
    } finally {
      reentrant = false
    }
  }
  return undefined
}

const noop = (): undefined => undefined
const logger = (): Record<string, unknown> => {
  const created: Record<string, unknown> = { setLevel: noop, getLevel: () => 3, trace: noop, debug: noop }
  return Object.assign(created, {
    info: noop,
    warn: noop,
    error: noop,
    log: noop,
    getLogger: logger,
    getLoggers: () => ({}),
  })
}

/** A package that is not installed: it loads, and any call throws. */
const missing = (name: string): unknown => {
  const stub: unknown = new Proxy(() => undefined, {
    get: (_, key) => (key === "__esModule" || typeof key === "symbol" ? undefined : stub),
    apply: () => {
      throw new Error(`npm package "${name}" is not installed`)
    },
  })
  return stub
}

const IBM = join(CORPUS, "ibm-openapi-validator")

const ALIASES: Readonly<Record<string, string>> = {
  "@ibm-cloud/openapi-ruleset-utilities": join(IBM, "packages/utilities/src/index.js"),
  "@ibm-cloud/openapi-ruleset-utilities/src/collections": join(IBM, "packages/utilities/src/collections/index.js"),
}

let installed = false

/** Installs the corpus hook once. */
export const installCorpusHooks = (): void => {
  if (installed) return
  installed = true
  Object.assign(shims(), {
    loglevel: logger(),
    "loglevel-plugin-prefix": { reg: noop, apply: noop },
    // IBM uses minimatch for debug logging only; the oracle ran with this stub
    minimatch: { minimatch: () => false },
    "string.prototype.matchall": (text: string, regexp: RegExp) => String.prototype.matchAll.call(text, regexp),
    "@microsoft.azure/openapi-validator-core": missing("@microsoft.azure/openapi-validator-core"),
    "@apidevtools/json-schema-ref-parser": missing("@apidevtools/json-schema-ref-parser"),
  })
  registerHooks({
    resolve(specifier, context, next) {
      if (reentrant) return next(specifier, context)
      if (Object.hasOwn(shims(), specifier)) return { url: SHIM + specifier, shortCircuit: true }
      const alias = ALIASES[specifier]
      if (alias !== undefined) return { url: pathToFileURL(alias).href, shortCircuit: true }
      try {
        return next(specifier, context)
      } catch (error) {
        const url = specifier.startsWith(".") || specifier.startsWith("/") ? undefined : fallback(specifier)
        if (url === undefined) throw error
        return { url, shortCircuit: true }
      }
    },
    load(url, context, next) {
      if (!url.startsWith(SHIM)) return next(url, context)
      const id = JSON.stringify(url.slice(SHIM.length))
      return {
        format: "commonjs",
        source: `module.exports = globalThis[Symbol.for("@api-spec/lint-loader.test-shims")][${id}];`,
        shortCircuit: true,
      }
    },
  })
}
