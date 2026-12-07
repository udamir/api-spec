// Test support: converted suites (OpenLint conformance, third-party rulesets, Spectral's function cases) run through
// the loader, `src/compat` and the engine, and compared with the Spectral 6.17.1 results they recorded.

import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join, sep } from "node:path"
import { parseDocument } from "../../../src/parse/index.ts"
import type { LintResult } from "../../../src/core/index.ts"
import { lint } from "../../../src/engine/index.ts"
import { bundle } from "../../../src/resolve/index.ts"
import type { LoadedRuleset } from "../../../src/config/index.ts"

export const FIXTURES = join(import.meta.dirname, "../../linter/fixtures")

export interface Fixture {
  readonly id: string
  readonly ruleset: Record<string, unknown>
  readonly documents: Readonly<Record<string, unknown>>
  readonly entry: string
  readonly anonymous?: boolean
  readonly cwd?: string
  readonly resolver?: string
  readonly rulesetPreprocess?: { readonly deleteRuleProperties?: readonly string[] }
  readonly expect: Record<string, unknown>
  readonly spectral: { readonly results?: readonly Comparable[]; readonly error?: unknown; readonly rejected?: boolean }
  readonly spectralStatus?: string
}

/** Every fixture of a suite directory, file by file in name order. */
export const loadSuite = (directory: string): Fixture[] =>
  readdirSync(directory)
    .filter((name) => name.endsWith(".json"))
    .sort()
    .flatMap((name) => JSON.parse(readFileSync(join(directory, name), "utf8")) as Fixture[])

export const loadBases = (directory: string): Record<string, unknown> => {
  const bases: Record<string, unknown> = {}
  let names: string[] = []
  try {
    names = readdirSync(join(directory, "bases"))
  } catch {
    return bases
  }
  for (const name of names)
    bases[name.replace(/\.json$/, "")] = JSON.parse(readFileSync(join(directory, "bases", name), "utf8"))
  return bases
}

const decode = (segment: string): string => segment.replace(/~1/g, "/").replace(/~0/g, "~")

type Operation = { op: "add" | "replace" | "remove"; path: string; value?: unknown }

const applyPatch = (base: unknown, patch: readonly Operation[]): unknown => {
  let root: unknown = structuredClone(base)
  for (const op of patch) {
    if (op.path === "") {
      if (op.op !== "remove") root = structuredClone(op.value)
      continue
    }
    const segments = op.path.slice(1).split("/").map(decode)
    const last = segments.pop() ?? ""
    const parent = segments.reduce<unknown>((node, key) => (node as Record<string, unknown>)[key], root) as Record<
      string,
      unknown
    >
    if (op.op === "remove") delete parent[last]
    else parent[last] = structuredClone(op.value)
  }
  return root
}

/** The text of a stored document: the text, `{ json }` or `{ base, patch }` (two-space JSON). */
export const documentText = (stored: unknown, bases: Readonly<Record<string, unknown>>): string => {
  if (typeof stored === "string") return stored
  const record = stored as { json?: unknown; base?: string; patch?: Operation[] }
  if ("json" in record) return JSON.stringify(record.json, null, 2)
  return JSON.stringify(applyPatch(bases[record.base ?? ""], record.patch ?? []), null, 2)
}

export interface Comparable {
  readonly code: string | number
  readonly message: string
  readonly path: readonly (string | number)[]
  readonly severity: number
  readonly source?: string
  readonly range: {
    readonly start: { line: number; character: number }
    readonly end: { line: number; character: number }
  }
}

const relativize = (text: string, base: string): string =>
  base === "" ? text : text.split(`${base}${sep}`).join("/").split(base).join("/")

/** Spectral's JSON formatter fields, sources and messages relative to the fixture directory. */
export const comparable = (results: readonly LintResult[], base: string): Comparable[] =>
  results.map((r) => ({
    code: r.code,
    message: relativize(r.message, base),
    path: [...r.path],
    severity: r.severity,
    ...(r.source === undefined
      ? {}
      : {
          source: r.source.startsWith(base)
            ? `/${r.source
                .slice(base.length + 1)
                .split(sep)
                .join("/")}`
            : r.source,
        }),
    range: { start: { ...r.range.start }, end: { ...r.range.end } },
  }))

/** A fresh directory with the fixture's files. */
export const materialize = (
  documents: Readonly<Record<string, unknown>>,
  bases: Readonly<Record<string, unknown>> = {},
): string => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "fast-lint-loader-")))
  for (const [name, stored] of Object.entries(documents)) {
    const file = join(base, name)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, documentText(stored, bases))
  }
  return base
}

export const removeDirectory = (directory: string): void => {
  rmSync(directory, { recursive: true, force: true })
}

const readText = (uri: string): Promise<string> => readFile(uri, "utf8")

/** Parses, bundles and lints a document as Spectral's CLI does with the ruleset. */
export const lintText = async (
  ruleset: LoadedRuleset,
  text: string,
  source: string | null,
  options: { readonly root?: string; readonly references?: "follow" | "ignore" } = {},
): Promise<LintResult[]> => {
  const { root, references = "follow" } = options
  const entry = parseDocument(text, source)
  const bundled = await bundle(entry, {
    readFile: readText,
    parse: (content, uri) => parseDocument(content, uri, { referenced: true }),
    ...(root === undefined ? {} : { root }),
    references,
  })
  const referenced = [...bundled.sources.keys()].filter((key) => key !== source)
  return lint(bundled, ruleset.forSource(source, referenced))
}

/** A result with its members in one order (fixtures record ranges with `character` first or second). */
const canonical = (result: Comparable): Comparable => ({
  code: result.code,
  message: result.message,
  path: result.path,
  severity: result.severity,
  ...(result.source === undefined ? {} : { source: result.source }),
  range: {
    start: { line: result.range.start.line, character: result.range.start.character },
    end: { line: result.range.end.line, character: result.range.end.character },
  },
})

/** The first difference between two result lists, or undefined. */
export const difference = (got: readonly Comparable[], recorded: readonly Comparable[]): string | undefined => {
  const actual = got.map(canonical)
  const expected = recorded.map(canonical)
  const a = JSON.stringify(actual)
  const e = JSON.stringify(expected)
  if (a === e) return undefined
  for (let i = 0; i < Math.max(actual.length, expected.length); i++) {
    const x = JSON.stringify(actual[i])
    const y = JSON.stringify(expected[i])
    if (x !== y) return `#${i}: got ${x ?? "nothing"}, Spectral ${y ?? "nothing"}`
  }
  return "order"
}
