// Test support: in-memory documents, bundles and small rules for unit tests (no parser, deterministic locations).

import type { Format, JsonPath, LintResult, NativeRule, ParsedDocument, Rule, Ruleset } from "../../src/core/index.ts"
import { getPath, range } from "../../src/core/index.ts"
import { bundle, type Bundle } from "../../src/resolve/index.ts"

export interface MemoryOptions {
  readonly diagnostics?: readonly LintResult[]
  readonly directives?: ParsedDocument["directives"]
  readonly extra?: Record<string, unknown>
}

const depthOf = (data: unknown, path: JsonPath): number => {
  let depth = 0
  while (depth < path.length && getPath(data, path.slice(0, depth + 1)) !== undefined) depth++
  return depth
}

/** A parsed document whose range for a path is `depth:0-depth:length` of the deepest existing node. */
export const memoryDocument = (source: string | null, data: unknown, options: MemoryOptions = {}): ParsedDocument => ({
  source,
  data,
  diagnostics: options.diagnostics ?? [],
  index: { hasRefs: JSON.stringify(data ?? null).includes('"$ref"') },
  locate: (path, closest) => {
    const depth = depthOf(data, path)
    if (depth < path.length && !closest) return undefined
    return { source, range: range(depth, 0, depth, path.length) }
  },
  ...(options.directives === undefined ? {} : { directives: options.directives }),
  ...options.extra,
})

/** Bundles in-memory files (JSON values by absolute path). */
export const memoryBundle = (
  entry: ParsedDocument,
  files: Readonly<Record<string, unknown>> = {},
  diagnostics: Readonly<Record<string, readonly LintResult[]>> = {},
): Promise<Bundle> =>
  bundle(entry, {
    readFile: async (uri) => {
      if (!Object.hasOwn(files, uri)) throw new Error(`ENOENT: no such file or directory, open '${uri}'`)
      return JSON.stringify(files[uri])
    },
    parse: (text, uri) => memoryDocument(uri, JSON.parse(text), { diagnostics: diagnostics[uri] ?? [] }),
  })

/** A format with a display name. */
export const format = (name: string, test: (data: unknown) => boolean): Format =>
  Object.assign((data: unknown) => test(data), { displayName: name })

export const nativeRule = (name: string, on: string[], extra: Partial<NativeRule> = {}): NativeRule => ({
  type: "native",
  name,
  description: null,
  message: null,
  severity: 1,
  recommended: true,
  formats: null,
  documentationUrl: null,
  on,
  needs: "raw",
  options: {},
  families: null,
  ...extra,
})

export const ruleset = (rules: Rule[], extra: Partial<Ruleset> = {}): Ruleset => ({
  rules: Object.fromEntries(rules.map((rule) => [rule.name, rule])),
  formats: [],
  parserOptions: { duplicateKeys: 0 },
  locationOverrides: [],
  ...extra,
})

/** Short form of the comparable fields of results. */
export const brief = (results: readonly LintResult[]): string[] =>
  results.map(
    (r) => `${r.code} ${r.severity} ${r.path.join("/")} ${r.message}${r.source === undefined ? "" : ` @${r.source}`}`,
  )

/** A rule that reports at each of `paths` once the document is walked (`at <path>`). */
export const reportAt = (name: string, paths: readonly JsonPath[], extra: Partial<NativeRule> = {}): NativeRule =>
  nativeRule(name, ["Api"], {
    finalize: (_state, context) => {
      for (const path of paths) context.report({ message: `at ${path.join(".")}`, path })
    },
    ...extra,
  })
