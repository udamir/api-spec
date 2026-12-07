// Test support for the C4a native rules (`src/rules` `native/meta`): rulesets compiled from vendor or
// canonical ids through the catalog with its native implementations (`loadNativeImplementations`, the wired path),
// in-memory lints through the engine, and results in Redocly's problem shape for comparison.

import type { LintResult, Ruleset } from "../../src/core/index.ts"
import { parseDocument } from "../../src/parse/index.ts"
import { lint } from "../../src/engine/index.ts"
import { bundle } from "../../src/resolve/index.ts"
import {
  compileCatalog,
  explicitSettings,
  loadCatalog,
  type Catalog,
  type Dialect,
} from "../../src/rules/catalog/index.ts"
import { loadNativeImplementations } from "../../src/rules/builtin/native.ts"

let catalog: Catalog | undefined

export const theCatalog = async (): Promise<Catalog> => (catalog ??= await loadCatalog(["api"]))

/** A setting written in a configuration: severity (and options) per rule id. */
export type Written = Readonly<
  Record<string, string | { readonly severity?: string; readonly [option: string]: unknown }>
>

/** The ruleset of rule ids written in a configuration of `dialect`, compiled with the catalog's native implementations. */
export const compileWritten = async (dialect: Dialect, written: Written): Promise<Ruleset> => {
  const all = await theCatalog()
  const settings = Object.entries(written).flatMap(([id, value]) => {
    const { severity, ...options } = typeof value === "string" ? { severity: value } : value
    // a Redocly rule configured by its options alone is an error
    return explicitSettings(all, dialect, id, { severity: severity ?? "error", options, layer: "test" }) ?? []
  })
  return compileCatalog({ catalog: all, settings, implementations: await loadNativeImplementations() }).ruleset
}

const ROOT = "/__meta__"

/** Lints the entry of in-memory documents (names relative to a virtual root) through the bundler and the engine. */
export const lintDocuments = async (
  documents: Readonly<Record<string, string>>,
  entry: string,
  ruleset: Ruleset,
): Promise<LintResult[]> => {
  const readFile = (uri: string): Promise<string> => {
    const text = documents[uri.startsWith(`${ROOT}/`) ? uri.slice(ROOT.length + 1) : uri.replace(/^\/+/, "")]
    return text === undefined ? Promise.reject(new Error(`ENOENT: ${uri}`)) : Promise.resolve(text)
  }
  const text = documents[entry] ?? ""
  const bundled = await bundle(parseDocument(text, `${ROOT}/${entry}`), {
    readFile,
    parse: (content, uri) => parseDocument(content, uri, { referenced: true }),
    root: "/",
  })
  return lint(bundled, ruleset, { referenceDiagnostics: "none" })
}

/** A problem as Redocly reports it (the fixtures' shape). */
export interface Problem {
  readonly ruleId: string
  readonly severity: string
  readonly message: string
  readonly pointer: string
  readonly source: string
  readonly reportOnKey: boolean
  readonly start?: { readonly line: number; readonly col: number }
  readonly from?: { readonly pointer: string; readonly source: string }
}

const escape = (segment: string | number): string => String(segment).replaceAll("~", "~0").replaceAll("/", "~1")

export const pointerOf = (path: readonly (string | number)[]): string => `#/${path.map(escape).join("/")}`

const relative = (source: string | undefined): string =>
  source === undefined ? "" : source.startsWith(`${ROOT}/`) ? source.slice(ROOT.length + 1) : source.replace(/^\/+/, "")

const SEVERITIES = ["error", "warn", "info", "hint"]

/** A fast-lint result as a Redocly problem. */
export const asProblem = (result: LintResult): Problem => ({
  ruleId: result.code,
  severity: SEVERITIES[result.severity] ?? "error",
  message: result.message,
  pointer: pointerOf(result.path),
  source: relative(result.source),
  reportOnKey: result.onKey === true,
  start: { line: result.range.start.line + 1, col: result.range.start.character + 1 },
  ...(result.from === undefined
    ? {}
    : { from: { pointer: pointerOf(result.from.path), source: relative(result.from.source) } }),
})

/** What two problems must share to be the same (Redocly's pointer escapes `/` and `~` only, as `pointerOf`). */
export const problemKey = (problem: Problem): string =>
  JSON.stringify([
    problem.ruleId,
    problem.severity,
    problem.message,
    decodeURI(problem.pointer),
    problem.source,
    problem.reportOnKey,
    problem.from?.pointer ?? null,
  ])

/**
 * The problems only one side has (a multiset difference by `problemKey`). Redocly can report one problem twice at one
 * place (`no-server-variables-empty-enum`: one per variable, all at `servers`); fast-lint keeps one result per
 * fingerprint, so repeats of a Redocly problem are counted as `repeats`, not compared.
 */
export const difference = (
  expected: readonly Problem[],
  actual: readonly Problem[],
): { missing: Problem[]; extra: Problem[]; repeats: number } => {
  const pool = new Map<string, Problem[]>()
  for (const problem of actual) pool.set(problemKey(problem), [...(pool.get(problemKey(problem)) ?? []), problem])
  const missing: Problem[] = []
  const unique = new Map(expected.map((problem) => [problemKey(problem), problem]))
  for (const problem of unique.values()) {
    const same = pool.get(problemKey(problem))
    if (same === undefined || same.length === 0) missing.push(problem)
    else same.pop()
  }
  return { missing, extra: [...pool.values()].flat(), repeats: expected.length - unique.size }
}
