// `aspec lint migrate` parity (STATUS stage M): for every vendor configuration of the in-repo fixtures (the OpenLint
// conformance rulesets, Redocly CLI's `redocly lint` e2e and rule unit configurations, vacuum's presets with an ignore
// file), the documents are linted with the original configuration and with the `aspec-lint.yaml` that `migrate` writes
// for it: the default migration must give identical results (code, severity, path, range, message, order) or reject
// the same way; `--native` agreement is reported per suite.

import { readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { MigrateOptions } from "@api-spec/lint-loader"
import type { LintOptions } from "@api-spec/lint-library"
import { afterAll, describe, expect, it } from "vite-plus/test"
import {
  agreement,
  agreementLine,
  lintWith,
  migrateIn,
  outcomeDifference,
  removeTree,
  total,
  writeTree,
  type Agreement,
} from "./migrate-support.ts"

const FIXTURES = join(import.meta.dirname, "../../library/test/fixtures")
const REDOCLY = join(import.meta.dirname, "fixtures/redocly-parity")
const API = /^(?:openapi|swagger|asyncapi|arazzo)\s*:|^\s*\{?\s*"(?:openapi|swagger|asyncapi|arazzo)"\s*:/m

interface Case {
  /** The files of the case. */
  readonly files: Readonly<Record<string, string>>
  /** The original configuration (relative to the case directory). */
  readonly config: string
  readonly documents: readonly string[]
  readonly migrate?: Omit<MigrateOptions, "cwd">
  /** Options of the original configuration's lint (vacuum's `--ignore-file`). */
  readonly lint?: Partial<LintOptions>
}

interface Tally {
  readonly identical: string[]
  readonly rejected: string[]
  readonly agreements: Agreement[]
  exact: number
}

const newTally = (): Tally => ({ identical: [], rejected: [], agreements: [], exact: 0 })

/** Lints a case with the original and the migrated configuration; the difference of the default migration. */
const check = async (id: string, item: Case, tally: Tally): Promise<string | undefined> => {
  const dir = writeTree(item.files)
  try {
    const before = await lintWith(join(dir, item.config), item.documents, dir, item.lint)
    const migrated = await migrateIn(dir, item.migrate)
    if ("errors" in migrated) {
      tally.rejected.push(id)
      return outcomeDifference(before, migrated, dir)
    }
    const after = await lintWith(migrated.file, item.documents, dir)
    const difference = outcomeDifference(before, after, dir)
    if (difference === undefined) tally.identical.push(id)
    const native = await migrateIn(dir, { ...item.migrate, native: true })
    if (!("errors" in native)) {
      const measured = agreement(before, await lintWith(native.file, item.documents, dir), dir)
      tally.agreements.push(measured)
      if (measured.identical === measured.vendor && measured.identical === measured.migrated) tally.exact++
    }
    return difference
  } finally {
    removeTree(dir)
  }
}

const suite = (name: string, cases: readonly (readonly [string, Case])[]): void => {
  const tally = newTally()
  describe(`aspec lint migrate: ${name}`, () => {
    for (const [id, item] of cases)
      it(id, async () => {
        expect(await check(id, item, tally)).toBeUndefined()
      })
    afterAll(() => {
      console.log(
        `${name}: ${String(tally.identical.length + tally.rejected.length)}/${String(cases.length)} identical with the migrated aspec-lint.yaml (${String(tally.rejected.length)} rejected alike)`,
      )
      console.log(agreementLine(name, tally.agreements.length, tally.exact, total(tally.agreements)))
    })
  })
}

// ------------------------------------------------------------------------------------------------ OpenLint (Spectral)

interface OpenLintFixture {
  readonly id: string
  readonly ruleset: { readonly file: string }
  readonly documents: Readonly<Record<string, string | { readonly json: unknown }>>
  readonly entry: string
}

const openLintCases = (): [string, Case][] =>
  readdirSync(join(FIXTURES, "openlint"))
    .filter((name) => name.endsWith(".json"))
    .sort()
    .flatMap((name) => JSON.parse(readFileSync(join(FIXTURES, "openlint", name), "utf8")) as OpenLintFixture[])
    .map((fixture) => {
      const files = Object.fromEntries(
        Object.entries(fixture.documents).map(([file, stored]) => [
          file.slice(1),
          typeof stored === "string" ? stored : JSON.stringify(stored.json, null, 2),
        ]),
      )
      const config = fixture.ruleset.file.slice(1)
      return [fixture.id, { files, config, documents: [fixture.entry.slice(1)], migrate: { files: [config] } }]
    })

suite("OpenLint rulesets", openLintCases())

// ------------------------------------------------------------------------------------------------ Redocly

interface RedoclyE2e {
  readonly name: string
  readonly args: readonly string[]
  readonly files: Readonly<Record<string, string>>
}

interface RedoclyUnit {
  readonly file: string
  readonly name: string
  readonly entry: string
  readonly documents: Readonly<Record<string, string>>
  readonly config: unknown
}

const apiDocuments = (files: Readonly<Record<string, string>>): string[] =>
  Object.keys(files)
    .filter((name) => /\.(?:ya?ml|json)$/.test(name) && !/redocly|lint-ignore/.test(name))
    .filter((name) => API.test((files[name] ?? "").slice(0, 4000)))
    .sort()

const e2eCases = (): [string, Case][] => {
  const cases = (JSON.parse(readFileSync(join(REDOCLY, "e2e.json"), "utf8")) as { cases: RedoclyE2e[] }).cases
  return cases
    .filter((item) => item.files["redocly.yaml"] !== undefined && apiDocuments(item.files).length > 0)
    .map((item, index): [string, Case] => [
      `${item.name} #${String(index)}`,
      { files: item.files, config: "redocly.yaml", documents: apiDocuments(item.files) },
    ])
}

suite("Redocly e2e configurations", e2eCases())

const unitCases = (): [string, Case][] =>
  (JSON.parse(readFileSync(join(REDOCLY, "unit.json"), "utf8")) as { cases: RedoclyUnit[] }).cases.map(
    (item, index): [string, Case] => [
      `${item.file} › ${item.name} #${String(index)}`,
      {
        files: { ...item.documents, "redocly.yaml": `${JSON.stringify(item.config)}\n` },
        config: "redocly.yaml",
        documents: [item.entry],
      },
    ],
  )

suite("Redocly rule unit configurations", unitCases())

// ------------------------------------------------------------------------------------------------ vacuum

const VACUUM_PRESETS: Readonly<Record<string, string>> = {
  "oas-recommended": "[[vacuum:oas, recommended]]",
  "oas-all": "[[vacuum:oas, all]]",
  owasp: "[[vacuum:owasp, recommended]]",
  "hard-mode": "[[vacuum:all, all]]",
  "asyncapi-all": "[[vacuum:asyncapi, all]]",
  "arazzo-all": "[[vacuum:arazzo, all]]",
  custom:
    "[[vacuum:oas, off]]\nrules:\n  info-contact: error\n  operation-tags: warn\n  my-title:\n    given: $.info\n    then:\n      field: title\n      function: truthy\n",
}

/** The API documents of Redocly's e2e cases, each case in its own directory. */
const e2eDocuments = (): { files: Record<string, string>; documents: string[] } => {
  const files: Record<string, string> = {}
  const documents: string[] = []
  const cases = (JSON.parse(readFileSync(join(REDOCLY, "e2e.json"), "utf8")) as { cases: RedoclyE2e[] }).cases
  for (const [index, item] of cases.entries()) {
    for (const [name, text] of Object.entries(item.files))
      if (!/redocly|lint-ignore|\.m?js$/.test(name)) files[`docs/${String(index)}/${name}`] = text
    documents.push(...apiDocuments(item.files).map((name) => `docs/${String(index)}/${name}`))
  }
  return { files, documents }
}

const vacuumCases = (): [string, Case][] => {
  const { files, documents } = e2eDocuments()
  return Object.entries(VACUUM_PRESETS).map(([name, extended]): [string, Case] => [
    name,
    {
      files: { ...files, "vacuum.yaml": `extends: ${extended}\n` },
      config: "vacuum.yaml",
      documents,
      migrate: { files: ["vacuum.yaml"] },
    },
  ])
}

suite("vacuum presets", vacuumCases())

/** A path segment as vacuum's ignore files write it. */
const segment = (part: string | number): string => (typeof part === "number" ? `[${String(part)}]` : `['${part}']`)

describe("aspec lint migrate: vacuum ignore file", () => {
  it("names the ignore file in aspec-lint.yaml and suppresses what vacuum's --ignore-file does", async () => {
    const { files, documents } = e2eDocuments()
    const dir = writeTree({ ...files, "vacuum.yaml": "extends: [[vacuum:oas, recommended]]\n" })
    try {
      const plain = await lintWith(join(dir, "vacuum.yaml"), documents, dir)
      const ids = new Set(["operation-description", "operation-tags", "info-description"])
      const results = "results" in plain ? plain.results.filter((result) => ids.has(result.code)).slice(0, 5) : []
      const paths = new Map<string, string[]>()
      for (const result of results)
        paths.set(result.code, [...(paths.get(result.code) ?? []), `$${result.path.map(segment).join("")}`])
      const ignore = [...paths].map(([code, list]) => `${code}:\n${list.map((path) => `  - "${path}"\n`).join("")}`)
      writeFileSync(join(dir, "vacuum-ignore.yaml"), ignore.join(""))
      const lint = { ignoreFiles: [join(dir, "vacuum-ignore.yaml")] }
      const before = await lintWith(join(dir, "vacuum.yaml"), documents, dir, lint)
      const migrated = await migrateIn(dir, { files: ["vacuum.yaml"], ignoreFiles: ["vacuum-ignore.yaml"] })
      if ("errors" in migrated) throw new Error(migrated.errors.join("; "))
      expect(migrated.config["ignoreFiles"]).toEqual(["vacuum-ignore.yaml"])
      const after = await lintWith(migrated.file, documents, dir)
      expect(outcomeDifference(before, after, dir)).toBeUndefined()
      expect("results" in before && "results" in plain && before.results.length < plain.results.length).toBe(true)
    } finally {
      removeTree(dir)
    }
  })
})
