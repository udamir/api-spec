// Converts the OpenLint conformance tests (openlint/spec v1/conformance, 240 tests) and the OpenLint interop cases
// (openlint/conformance cases/, 14 cases) into fast-lint fixtures (design 10 §10.4), and records what the
// Spectral 6.17.1 CLI does with each (`spectral lint <document> -r <ruleset>`, run in process).
//
// Usage: node scripts/convert/openlint-conformance.ts
// Reads $FAST_LINT_TEST_CORPUS/openlint-{spec,conformance}, writes packages/fast-lint/test/fixtures/openlint.

import { cpSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, relative, sep } from "node:path"

import { compareOpenLint } from "./openlint-compare.ts"
import type { OpenLintExpect } from "./openlint-compare.ts"
import {
  CORPUS,
  FIXTURES,
  cliLint,
  errorText,
  exists,
  normalizeResults,
  readText,
  resetFixtureDir,
  sourceOf,
  writeJson,
} from "./rulesets-shared-oracle.ts"
import type { Source, SpectralResult } from "./rulesets-shared-oracle.ts"

const OUT = join(FIXTURES, "openlint")
const SPEC = sourceOf("openlint-spec")
const INTEROP = sourceOf("openlint-conformance")
const SPEC_DIR = join(CORPUS, "openlint-spec/v1/conformance")
const INTEROP_DIR = join(CORPUS, "openlint-conformance/cases")
/** The document openlint/conformance run.mjs lints when a test has none (ruleset-only tests). */
const STUB = "openapi: 3.1.0\ninfo:\n  title: Stub\n  version: 1.0.0\npaths: {}\n"
/** Files of a case that are test metadata or another tool's translation, not linter input. */
const METADATA = new Set(["test.json", "expected.json", "redocly.yaml"])

interface RawCase {
  readonly suite: Source
  readonly dir: string
  readonly file: string
  readonly name: string
  readonly ruleset: string
  readonly document: string | undefined
  readonly expect: OpenLintExpect
  readonly extra: Record<string, unknown>
}

const walk = (dir: string, marker: string): string[] =>
  readdirSync(dir)
    .sort()
    .flatMap((name) => {
      const path = join(dir, name)
      if (!statSync(path).isDirectory()) return []
      return exists(join(path, marker)) ? [path] : walk(path, marker)
    })

const listFiles = (dir: string, base = dir): string[] =>
  readdirSync(dir)
    .sort()
    .flatMap((name) => {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) return listFiles(path, base)
      return METADATA.has(name) && dir === base ? [] : [relative(base, path).split(sep).join("/")]
    })

const specCases = (): RawCase[] =>
  walk(SPEC_DIR, "test.json").map((dir) => {
    const test = JSON.parse(readText(join(dir, "test.json"))) as {
      for: string[]
      purpose: string
      ruleset: string
      document?: string
      expect: OpenLintExpect
    }
    const name = relative(SPEC_DIR, dir).split(sep).join("/")
    return {
      suite: SPEC,
      dir,
      file: `v1/conformance/${name}/test.json`,
      name,
      ruleset: test.ruleset,
      document: test.document,
      expect: test.expect,
      extra: { for: test.for, purpose: test.purpose },
    }
  })

const interopCases = (): RawCase[] =>
  walk(INTEROP_DIR, "expected.json").map((dir) => {
    const test = JSON.parse(readText(join(dir, "expected.json"))) as {
      description: string
      expected: readonly Record<string, unknown>[]
    }
    const name = relative(INTEROP_DIR, dir).split(sep).join("/")
    return {
      suite: INTEROP,
      dir,
      file: `cases/${name}/expected.json`,
      name,
      ruleset: "ruleset.yaml",
      document: "document.yaml",
      expect: { results: test.expected },
      extra: { purpose: test.description },
    }
  })

type Outcome = { readonly results: SpectralResult[] } | { readonly rejected: true; readonly error: string }

/** Lints a copy of the case in a fresh directory, so that sources and messages relativize to `/`. */
const runSpectral = async (raw: RawCase, entry: string): Promise<Outcome> => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "openlint-")))
  try {
    cpSync(raw.dir, base, { recursive: true })
    if (raw.document === undefined) writeFileSync(join(base, entry), STUB)
    const results = await cliLint(join(base, raw.ruleset), join(base, entry))
    return { results: normalizeResults(results, base) }
  } catch (error) {
    return { rejected: true, error: errorText(error, base) }
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
}

const convert = async (raw: RawCase): Promise<Record<string, unknown>> => {
  const entry = raw.document ?? "stub.yaml"
  const documents: Record<string, string> = {}
  for (const file of listFiles(raw.dir)) documents[`/${file}`] = readText(join(raw.dir, file))
  if (raw.document === undefined) documents["/stub.yaml"] = STUB
  const spectral = await runSpectral(raw, entry)
  const verdict = compareOpenLint(raw.expect, "results" in spectral ? spectral.results : null, `/${entry}`)
  return {
    id: `${raw.suite.name}/${raw.name}`,
    source: {
      suite: raw.suite.name,
      repository: raw.suite.repository,
      commit: raw.suite.commit,
      file: raw.file,
      case: raw.name,
    },
    type: "lint",
    ...raw.extra,
    ruleset: { file: `/${raw.ruleset}` },
    documents,
    entry: `/${entry}`,
    ...(raw.document === undefined ? { stubEntry: true } : {}),
    expect: { match: verdict.match, ...raw.expect },
    spectral,
    ...(verdict.status === "exact" ? {} : { spectralStatus: verdict.status, divergence: verdict.reason }),
  }
}

const groupOf = (raw: RawCase): string =>
  raw.suite === INTEROP ? "interop" : `spec-${raw.name.slice(0, raw.name.indexOf("/"))}`

const main = async (): Promise<void> => {
  resetFixtureDir(
    OUT,
    [SPEC, INTEROP],
    "Converted from the OpenLint specification conformance tests and the OpenLint interop cases by `node scripts/convert/openlint-conformance.ts`. Each case keeps its provenance in `source`.",
  )
  const groups = new Map<string, Record<string, unknown>[]>()
  const counts = { total: 0, divergent: 0 }
  for (const raw of [...specCases(), ...interopCases()]) {
    const fixture = await convert(raw)
    const group = groupOf(raw)
    groups.set(group, [...(groups.get(group) ?? []), fixture])
    counts.total++
    if ("divergence" in fixture) counts.divergent++
  }
  mkdirSync(OUT, { recursive: true })
  for (const [group, cases] of groups) writeJson(join(OUT, `${group}.json`), cases)
  process.stdout.write(`openlint: ${counts.total} cases, ${counts.divergent} differ from Spectral 6.17.1\n`)
}

await main()
