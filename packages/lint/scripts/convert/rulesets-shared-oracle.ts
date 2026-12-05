// Shared helpers of the OpenLint and third-party ruleset converters (design 10 §10.4): provenance from
// SOURCES.tsv, licence notices, deterministic JSON output and the Spectral 6.17.1 oracle (the CLI's own
// ruleset loader and lint service, or spectral-core for harnesses that build their ruleset in code).

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { join, relative, resolve, sep } from "node:path"

export const require = createRequire(import.meta.url)
export const ROOT = resolve(import.meta.dirname, "../..")
export const CORPUS = process.env["FAST_LINT_TEST_CORPUS"] ?? resolve(ROOT, "../fast-linter-test-corpus")
export const FIXTURES = join(ROOT, "packages/fast-lint/test/fixtures")

export interface Source {
  readonly name: string
  readonly repository: string
  readonly ref: string
  readonly commit: string
  readonly licence: string
}

export const sourceOf = (name: string): Source => {
  const line = readFileSync(join(CORPUS, "SOURCES.tsv"), "utf8")
    .split("\n")
    .find((l) => l.startsWith(`${name}\t`))
  if (line === undefined) throw new Error(`${name} is not in SOURCES.tsv`)
  const [, repository = "", ref = "", licence = ""] = line.split("\t")
  const commit = /\(([0-9a-f]{40})\)/.exec(ref)?.[1] ?? ref
  return { name, repository: repository.replace(/\.git$/, ""), ref, commit, licence }
}

const INLINE = 100

/** JSON with two-space indentation where a value's one-line form is longer than 100 characters. */
export const formatJson = (value: unknown, indent = ""): string => {
  const flat = JSON.stringify(value)
  if (flat === undefined || flat.length <= INLINE || typeof value !== "object" || value === null) return flat ?? "null"
  const inner = `${indent}  `
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]"
    return `[\n${value.map((v: unknown) => inner + formatJson(v ?? null, inner)).join(",\n")}\n${indent}]`
  }
  const entries = Object.entries(value).filter(([, v]) => v !== undefined)
  if (entries.length === 0) return "{}"
  return `{\n${entries.map(([k, v]) => `${inner}${JSON.stringify(k)}: ${formatJson(v, inner)}`).join(",\n")}\n${indent}}`
}

/** Byte-stable JSON (see `formatJson`), trailing newline. */
export const writeJson = (file: string, value: unknown): void => {
  writeFileSync(file, `${formatJson(value)}\n`)
}

/** Empties `dir` (idempotent re-runs) and writes its LICENSE-NOTICE.md. */
export const resetFixtureDir = (dir: string, sources: readonly Source[], note: string): void => {
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const lines = [
    "# Licence notice",
    "",
    note,
    "",
    ...sources.flatMap((s) => [
      `## ${s.name}`,
      "",
      `Repository ${s.repository}, ref ${s.ref}, licence ${s.licence}. The converted test data keep the copyright and licence of that repository; the full licence text is in the LICENSE file of the repository at that commit.`,
      "",
    ]),
  ]
  writeFileSync(join(dir, "LICENSE-NOTICE.md"), lines.join("\n"))
}

export interface Position {
  readonly line: number
  readonly character: number
}

export interface SpectralResult {
  readonly code: string | number
  readonly message: string
  readonly path: readonly (string | number)[]
  readonly severity: number
  readonly source?: string | undefined
  readonly range: { readonly start: Position; readonly end: Position }
}

/** Replaces the absolute `base` directory in a text by `/` (sources and messages become fixture-relative). */
export const relativize = (text: string, base: string): string =>
  base === "" ? text : text.split(`${base}${sep}`).join("/").split(base).join("/")

const relativeSource = (source: string | undefined, base: string): string | undefined => {
  if (source === undefined) return undefined
  if (!source.startsWith(base)) return source
  return `/${relative(base, source).split(sep).join("/")}`
}

/** The fields of Spectral's JSON formatter, with `source` relative to the fixture. */
export const normalizeResults = (results: readonly SpectralResult[], base: string): SpectralResult[] =>
  results.map((r) => ({
    code: r.code,
    message: relativize(r.message, base),
    path: [...r.path],
    severity: r.severity,
    ...(r.source === undefined ? {} : { source: relativeSource(r.source, base) }),
    range: { start: { ...r.range.start }, end: { ...r.range.end } },
  }))

const firstLine = (text: string): string => text.split("\n").find((line) => line.trim() !== "") ?? ""

/** The error's message, with the messages of an AggregateError's errors (Spectral's ruleset validation). */
export const errorText = (error: unknown, base: string): string => {
  const message = firstLine(error instanceof Error ? error.message : String(error))
  const inner = error instanceof AggregateError ? error.errors.map((e: unknown) => errorText(e, base)) : []
  return relativize([message, ...inner].filter((m) => m !== "").join("; "), base)
}

interface CliLinter {
  readonly lint: (
    documents: string[],
    flags: Record<string, unknown>,
  ) => Promise<{ results: SpectralResult[]; resolvedRuleset: unknown }>
}

/** `spectral lint <document> -r <ruleset>` of the Spectral 6.17.1 CLI, in process. */
export const cliLint = async (ruleset: string, document: string): Promise<SpectralResult[]> => {
  const { lint } = require("@stoplight/spectral-cli/dist/services/linter/linter.js") as CliLinter
  const out = await lint([document], {
    ruleset,
    encoding: "utf8",
    format: ["json"],
    output: {},
    failSeverity: "error",
    displayOnlyFailures: false,
    ignoreUnknownFormat: false,
    failOnUnmatchedGlobs: false,
  })
  return out.results
}

export const readText = (file: string): string => readFileSync(file, "utf8")

export const exists = existsSync

export interface SpectralLike {
  setRuleset(ruleset: unknown): void
  run(document: unknown): Promise<SpectralResult[]>
  ruleset?: { rules: Record<string, { severity: unknown }> }
}

export interface Core {
  readonly Spectral: new (options?: Record<string, unknown>) => SpectralLike
  readonly Document: new (input: string, parser: unknown, source?: string) => { input: string; source?: string | null }
}

export const core = (): Core => require("@stoplight/spectral-core") as Core
const yamlParser = (): unknown => (require("@stoplight/spectral-parsers") as { Yaml: unknown }).Yaml
const stringify = (value: unknown): string =>
  (require("@stoplight/json") as { stringify(v: unknown, r: undefined, s: number): string }).stringify(
    value,
    undefined,
    2,
  )

export interface PreparedDocument {
  /** Fixture-relative name of the entry document (`/document.json` or `/document.yaml`). */
  readonly entry: string
  readonly text: string
  /** A spectral-core Document without a source, as `spectral.run(value)` builds one. */
  readonly document: unknown
}

/**
 * What Spectral lints for what a test passes to `run`: a string as is, a Document's input, any other value as
 * `spectral.run` stringifies it (two-space JSON) unless the harness stringified it first. The Document has no
 * source, as in the upstream harnesses: Spectral then reports results at resolved paths (through `$ref`s) and
 * results carry no `source`; relative `$ref`s resolve against the working directory.
 */
export const prepareDocument = (input: unknown): PreparedDocument => {
  const { Document } = core()
  const text = input instanceof Document ? input.input : typeof input === "string" ? input : stringify(input)
  const entry = /^\s*[[{]/.test(text) ? "/document.json" : "/document.yaml"
  return { entry, text, document: new Document(text, yamlParser()) }
}
