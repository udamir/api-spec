// Converts the JSON-Schema-Test-Suite (validation tests, required and optional) into fast-lint fixtures
// (design 10 §10.4: `type: "validate"`, `match: "validity"`) for draft 4, 6, 7, 2019-09 and 2020-12, and records
// where Spectral's Ajv 8 instances disagree with the suite (fast-lint follows Ajv: Spectral parity wins).
//
// Usage: node scripts/convert/validator-json-schema-test-suite.ts
// Reads $FAST_LINT_TEST_CORPUS/json-schema-test-suite, writes packages/validator/test/fixtures/json-schema-test-suite.

import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { join, resolve } from "node:path"

const require = createRequire(import.meta.url)
const ROOT = resolve(import.meta.dirname, "../..")
const CORPUS = process.env["FAST_LINT_TEST_CORPUS"] ?? resolve(ROOT, "../fast-linter-test-corpus")
const SUITE = join(CORPUS, "json-schema-test-suite")
const TESTS = join(SUITE, "validation/tests")
const OUT = join(ROOT, "packages/validator/test/fixtures/json-schema-test-suite")

const DIALECTS: readonly (readonly [string, number])[] = [
  ["draft4", 4],
  ["draft6", 6],
  ["draft7", 7],
  ["draft2019-09", 2019],
  ["draft2020-12", 2020],
]

interface SourceLine {
  readonly repository: string
  readonly commit: string
  readonly licence: string
}

const source = (): SourceLine => {
  const line = readFileSync(join(CORPUS, "SOURCES.tsv"), "utf8")
    .split("\n")
    .find((l) => l.startsWith("json-schema-test-suite\t"))
  const [, repository = "", ref = "", licence = ""] = (line ?? "").split("\t")
  const commit = /\(([0-9a-f]{40})\)/.exec(ref)?.[1] ?? ref
  return { repository: repository.replace(/\.git$/, ""), commit, licence }
}

/** The suite's compatibility algorithm (validation/README.md). */
const compatible = (compatibility: string | undefined, version: number): boolean => {
  if (compatibility === undefined) return true
  let valid = true
  for (const constraint of compatibility.split(",")) {
    const match = /^(<=|=)?(\d+)$/.exec(constraint.trim())
    if (match === null) return false
    const bound = Number(match[2])
    valid = match[1] === "<=" ? version <= bound : match[1] === "=" ? version === bound : version >= bound
    if (version <= bound) break
  }
  return valid
}

// Spectral's Ajv instances (spectral-functions 1.11.1 src/schema/ajv.ts), plus the suite's external schemas.
const AjvBase = require("ajv").default
const Ajv2019 = require("ajv/dist/2019").default
const Ajv2020 = require("ajv/dist/2020").default
const AjvDraft4 = require("ajv-draft-04")
const addFormats = require("ajv-formats")
const draft6 = require("ajv/dist/refs/json-schema-draft-06.json")
const draft4 = require("@stoplight/spectral-functions/dist/schema/draft4.json")

const ajvFor = (dialect: string, external: Record<string, unknown>) => {
  const Ajv =
    dialect === "draft4"
      ? AjvDraft4
      : dialect === "draft2019-09"
        ? Ajv2019
        : dialect === "draft2020-12"
          ? Ajv2020
          : AjvBase
  const options = {
    allErrors: false,
    meta: true,
    messages: true,
    strict: false,
    allowUnionTypes: true,
    logger: false,
    unicodeRegExp: false,
  }
  const ajv = new Ajv(options)
  addFormats(ajv)
  if (Ajv === AjvBase) {
    ajv.addSchema(draft4)
    ajv.addSchema(draft6)
  }
  for (const [uri, schema] of Object.entries(external)) ajv.addSchema(structuredClone(schema), uri)
  return ajv
}

type Outcome = boolean | { readonly error: string }

/** What Spectral's `schema` function gets from Ajv for one instance. */
const spectralOutcome = (
  dialect: string,
  schema: unknown,
  external: Record<string, unknown>,
  data: unknown,
): Outcome => {
  if (typeof schema !== "object" || schema === null) return { error: "Invalid value used as weak map key" }
  try {
    const validate = ajvFor(dialect, external).compile(structuredClone(schema))
    return validate(structuredClone(data)) as boolean
  } catch (error) {
    return { error: (error as Error).message }
  }
}

interface TestCase {
  readonly description: string
  readonly compatibility?: string
  readonly schema: unknown
  readonly externalSchemas?: Record<string, unknown>
  readonly tests: readonly { readonly description: string; readonly data: unknown; readonly valid: boolean }[]
}

const listFiles = (): string[] => [
  ...readdirSync(TESTS).filter((f) => f.endsWith(".json")),
  ...readdirSync(join(TESTS, "optional"))
    .filter((f) => f.endsWith(".json"))
    .map((f) => `optional/${f}`),
]

const convertFile = (file: string, src: SourceLine) => {
  const suite = JSON.parse(readFileSync(join(TESTS, file), "utf8")) as { tests: TestCase[] }
  return suite.tests.flatMap((tc, index) => {
    const dialects = DIALECTS.filter(([, version]) => compatible(tc.compatibility, version)).map(([name]) => name)
    if (dialects.length === 0) return []
    const external = tc.externalSchemas ?? {}
    const cases = tc.tests.map((t) => {
      const spectral: Record<string, Outcome> = {}
      for (const dialect of dialects) {
        const outcome = spectralOutcome(dialect, tc.schema, external, t.data)
        if (outcome !== t.valid) spectral[dialect] = outcome
      }
      return {
        description: t.description,
        data: t.data,
        valid: t.valid,
        ...(Object.keys(spectral).length > 0 ? { spectral } : {}),
      }
    })
    return [
      {
        id: `json-schema-test-suite/${file}#${index}`,
        source: {
          suite: "json-schema-test-suite",
          repository: src.repository,
          commit: src.commit,
          file: `validation/tests/${file}`,
        },
        type: "validate",
        description: tc.description,
        dialects,
        schema: tc.schema,
        ...(tc.externalSchemas === undefined ? {} : { externalSchemas: tc.externalSchemas }),
        cases,
        expect: { match: "validity" },
      },
    ]
  })
}

type Fixture = ReturnType<typeof convertFile>[number]

/** Markdown table of the cases where Spectral's Ajv disagrees with the suite, per source file and dialect. */
const differences = (byFile: ReadonlyMap<string, readonly Fixture[]>): string => {
  const rows: string[] = []
  for (const [file, fixtures] of byFile) {
    for (const fixture of fixtures) {
      for (const c of fixture.cases) {
        if (!("spectral" in c)) continue
        for (const [dialect, outcome] of Object.entries(c.spectral)) {
          const ajv =
            typeof outcome === "boolean"
              ? outcome
                ? "valid"
                : "invalid"
              : `throws: ${outcome.error.replace(/\|/g, "\\|")}`
          rows.push(
            `| ${file} | ${fixture.description.replace(/\|/g, "\\|")} | ${c.description.replace(/\|/g, "\\|")} | ${dialect} | ${c.valid ? "valid" : "invalid"} | ${ajv} |`,
          )
        }
      }
    }
  }
  return [
    "# Where fast-lint follows Ajv instead of the suite",
    "",
    `Generated by \`scripts/convert/validator-json-schema-test-suite.ts\`: ${rows.length} (test, dialect) pairs where Spectral's Ajv 8 instances (and so fast-lint) disagree with the JSON-Schema-Test-Suite: formats Ajv does not know or checks differently, Ajv's own deviations (dynamic and recursive references, unevaluated keywords, \`$id\` resolution) and schemas Spectral cannot compile (a boolean root schema, Ajv's stack overflows).`,
    "",
    "| File | Test case | Test | Dialect | Suite | Spectral (Ajv) |",
    "|---|---|---|---|---|---|",
    ...rows,
    "",
  ].join("\n")
}

const main = (): void => {
  const src = source()
  rmSync(OUT, { recursive: true, force: true })
  mkdirSync(join(OUT, "optional"), { recursive: true })
  let fixtures = 0
  const byFile = new Map<string, readonly Fixture[]>()
  for (const file of listFiles()) {
    const converted = convertFile(file, src)
    if (converted.length === 0) continue
    fixtures += converted.length
    byFile.set(file, converted)
    writeFileSync(join(OUT, file), `${JSON.stringify(converted, null, 1)}\n`)
  }
  writeFileSync(join(OUT, "DIFFERENCES.md"), differences(byFile))
  const notice = [
    "# JSON-Schema-Test-Suite",
    "",
    `The fixtures in this folder are converted by \`scripts/convert/validator-json-schema-test-suite.ts\` from the JSON-Schema-Test-Suite (${src.repository}, commit ${src.commit}), \`validation/tests\` and \`validation/tests/optional\`. Each fixture keeps its source file. Where Spectral's Ajv 8 instances disagree with the suite, the case records Ajv's outcome under \`spectral\` and fast-lint follows it.`,
    "",
    `Licence: ${src.licence}.`,
    "",
    "```text",
    readFileSync(join(SUITE, "LICENSE"), "utf8").trim(),
    "```",
    "",
  ].join("\n")
  writeFileSync(join(OUT, "LICENSE-NOTICE.md"), notice)
  console.log(`json-schema-test-suite: ${fixtures} fixtures written to ${OUT}`)
}

main()
