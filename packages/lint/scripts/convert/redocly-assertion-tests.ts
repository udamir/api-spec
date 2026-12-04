// Converts Redocly CLI 2.87.0's tests of configurable rules (Redocly/redocly-cli @redocly/cli@2.87.0, MIT) into
// fixtures of fast-lint's Redocly assertions (stage C7):
//
// - unit: `packages/core/src/rules/common/assertions/__tests__/{asserts,utils,index}.test.ts` run with stand-ins for
//   Redocly's modules that record every call of an assertion function or helper with its arguments and the block's
//   expectation (`toEqual`, `toBe`, `toBeTruthy`, `toBeFalsy`, `toThrow`); `lintDocument` calls become lint cases
//   linted by Redocly CLI (the oracle). Visitor-structure snapshots (Redocly's walker internals) are counted.
// - lint: every e2e case of `tests/e2e/lint` and `tests/e2e/lint-config` whose `redocly.yaml` has a `rule/…`, with its
//   files, the documents Redocly lints and Redocly CLI's problems (`REDOCLY_TELEMETRY=off`), or the error it stops with.
//
//   node scripts/convert/redocly-assertion-tests.ts [redocly-cli checkout]
//   → packages/functions/test/fixtures/redocly-assertions/unit.json
//   → packages/fast-lint/test/fixtures/redocly-assertions/cases.json

import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, relative, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { REDOCLY, toProblem, type Problem } from "./redocly-cli.ts"

const ROOT = resolve(import.meta.dirname, "../..")
const CHECKOUT = process.argv[2] ?? resolve(ROOT, "../fast-linter-test-corpus/redocly-cli")
const TESTS = join(CHECKOUT, "packages/core/src/rules/common/assertions/__tests__")
const E2E = join(CHECKOUT, "tests/e2e")
const UNIT_OUT = join(ROOT, "packages/functions/test/fixtures/redocly-assertions/unit.json")
const LINT_OUT = join(ROOT, "packages/fast-lint/test/fixtures/redocly-assertions/cases.json")

// ------------------------------------------------------------------------------------------------ Redocly CLI runs

interface CliProblem {
  readonly ruleId: string
  readonly ignored?: boolean
}

interface Run {
  readonly problems: Problem[]
  /** The error Redocly stops with (`Something went wrong …`), when it does. */
  readonly error: string | null
}

const jsonValues = (text: string): unknown[] => {
  const start = text.indexOf("{")
  if (start < 0) return []
  const values: unknown[] = []
  let depth = 0
  let from = -1
  let quoted = false
  for (let i = start; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch === "\\") i++
      else if (ch === '"') quoted = false
    } else if (ch === '"') quoted = true
    else if (ch === "{") {
      if (depth++ === 0) from = i
    } else if (ch === "}" && --depth === 0) values.push(JSON.parse(text.slice(from, i + 1)))
  }
  return values
}

const runRedocly = (dir: string, args: readonly string[]): Run => {
  const run = spawnSync(REDOCLY, ["lint", "--format", "json", "--max-problems", "100000", ...args], {
    cwd: dir,
    env: { ...process.env, REDOCLY_TELEMETRY: "off", REDOCLY_SUPPRESS_UPDATE_NOTICE: "true", NO_COLOR: "1" },
    encoding: "utf8",
    maxBuffer: 1 << 28,
  })
  const problems = jsonValues(run.stdout)
    .flatMap((value) => (value as { problems?: CliProblem[] }).problems ?? [])
    .filter((problem) => problem.ruleId.startsWith("rule/") && problem.ignored !== true)
    .map((problem) => toProblem(problem as Parameters<typeof toProblem>[0], dir))
  const wrong = /Something went wrong[^\n]*\n\s*\n\s*- ([^\n]+)/.exec(run.stderr + run.stdout)
  return { problems, error: wrong?.[1]?.trim() ?? null }
}

// ------------------------------------------------------------------------------------------------ e2e cases

interface LintCase {
  readonly id: string
  readonly files: Record<string, string>
  /** The documents Redocly lints, relative to the case directory. */
  readonly documents: readonly string[]
  readonly problems: readonly Problem[]
  readonly error: string | null
}

const listFiles = (directory: string, base = directory): string[] =>
  readdirSync(directory).flatMap((name) => {
    const path = join(directory, name)
    if (statSync(path).isDirectory()) return listFiles(path, base)
    return /\.(ya?ml|json|mjs|js|graphql)$/.test(name) && name !== "snapshot.txt" ? [relative(base, path)] : []
  })

const rootsOf = (config: string): string[] =>
  [...config.matchAll(/^\s+root:\s*['"]?([^'"\s#]+)/gm)].map((match) => (match[1] ?? "").replace(/^\.\//, ""))

const lintCase = (group: string, name: string): LintCase => {
  const dir = join(E2E, group, name)
  const files = Object.fromEntries(listFiles(dir).map((file) => [file, readFileSync(join(dir, file), "utf8")]))
  if (group === "lint-config") {
    const fixture = "valid-openapi.yaml"
    files[fixture] = readFileSync(join(E2E, "lint-config/__fixtures__", fixture), "utf8")
    const run = runRedocly(dir, [join(E2E, "lint-config/__fixtures__", fixture)])
    const problems = run.problems.map((problem) => ({ ...problem, source: fixture }))
    return { id: `${group}/${name}`, files, documents: [fixture], problems, error: run.error }
  }
  const documents = [...new Set(rootsOf(files["redocly.yaml"] ?? ""))].filter((root) => Object.hasOwn(files, root))
  const run = runRedocly(dir, [])
  return { id: `${group}/${name}`, files, documents, ...run }
}

const lintCases = (): LintCase[] =>
  ["lint", "lint-config"].flatMap((group) =>
    readdirSync(join(E2E, group))
      .filter((name) => {
        const config = join(E2E, group, name, "redocly.yaml")
        return existsSync(config) && /^\s+rule\//m.test(readFileSync(config, "utf8"))
      })
      .sort()
      .map((name) => lintCase(group, name)),
  )

// ------------------------------------------------------------------------------------------------ unit tests

const STANDIN = join(import.meta.dirname, "redocly-assertion-standins.ts")

/** A test file with its imports replaced by the stand-ins. */
const rewritten = (file: string): string => {
  const text = readFileSync(join(TESTS, file), "utf8").replace(/^import[\s\S]*?from '[^']+';\n/gm, "")
  return `import { ${STANDIN_NAMES.join(", ")} } from ${JSON.stringify(pathToFileURL(STANDIN).href)}\n${text}`
}

const STANDIN_NAMES = [
  "describe",
  "it",
  "test",
  "expect",
  "vi",
  "Location",
  "asserts",
  "buildAssertCustomFunction",
  "getIntersectionLength",
  "isOrdered",
  "runAssertion",
  "buildVisitorObject",
  "buildSubjectVisitor",
  "Assertions",
  "outdent",
  "parseYamlToDocument",
  "replaceSourceWithRef",
  "createConfig",
  "lintDocument",
  "BaseResolver",
]

interface Recorded {
  readonly cases: {
    readonly test: string
    readonly call: Record<string, unknown>
    readonly expect: Record<string, unknown>
  }[]
  readonly lint: {
    readonly test: string
    readonly document: { text: string; name: string }
    readonly config: unknown
  }[]
  readonly snapshots: string[]
}

const unitCases = async (): Promise<Recorded & { readonly files: readonly string[] }> => {
  const directory = mkdtempSync(join(tmpdir(), "redocly-assertion-tests-"))
  const files = ["asserts.test.ts", "utils.test.ts", "index.test.ts"]
  const standins = (await import(pathToFileURL(STANDIN).href)) as {
    run: () => Promise<Recorded>
    at: (file: string) => void
  }
  for (const file of files) {
    const target = join(directory, file)
    writeFileSync(target, rewritten(file))
    standins.at(file)
    await import(pathToFileURL(target).href)
  }
  return { ...(await standins.run()), files }
}

/** `lintDocument` calls of the unit tests, linted by Redocly CLI. */
const unitLintCases = (recorded: Recorded["lint"]): LintCase[] =>
  recorded.map((item, index) => {
    const dir = mkdtempSync(join(tmpdir(), "redocly-assertion-lint-"))
    const config = `rules:\n${Object.entries((item.config as { rules: Record<string, unknown> }).rules)
      .map(([id, value]) => `  ${JSON.stringify(id)}: ${JSON.stringify(value)}`)
      .join("\n")}\n`
    const files = { "redocly.yaml": config, [item.document.name]: item.document.text }
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true })
      writeFileSync(join(dir, name), text)
    }
    const run = runRedocly(dir, [item.document.name])
    return { id: `unit/index.test.ts#${String(index)} ${item.test}`, files, documents: [item.document.name], ...run }
  })

/** Hand-written cases (`crafted/<name>`: a `redocly.yaml` and the documents it names), linted by Redocly CLI. */
const CRAFTED = join(dirname(LINT_OUT), "crafted")

const craftedCases = (): LintCase[] =>
  readdirSync(CRAFTED)
    .sort()
    .map((name) => {
      const dir = join(CRAFTED, name)
      const files = Object.fromEntries(listFiles(dir).map((file) => [file, readFileSync(join(dir, file), "utf8")]))
      const documents = rootsOf(files["redocly.yaml"] ?? "")
      return { id: `crafted/${name}`, files, documents, ...runRedocly(dir, []) }
    })

const unit = await unitCases()
const lint = [...lintCases(), ...unitLintCases(unit.lint), ...craftedCases()]
mkdirSync(dirname(UNIT_OUT), { recursive: true })
mkdirSync(dirname(LINT_OUT), { recursive: true })
writeFileSync(
  UNIT_OUT,
  `${JSON.stringify({ source: "Redocly CLI 2.87.0 (MIT)", files: unit.files, snapshots: unit.snapshots, cases: unit.cases }, null, 2)}\n`,
)
writeFileSync(LINT_OUT, `${JSON.stringify({ source: "Redocly CLI 2.87.0 (MIT)", cases: lint }, null, 2)}\n`)
console.log(
  `unit: ${String(unit.cases.length)} expectations, ${String(unit.snapshots.length)} visitor snapshots; lint: ${String(lint.length)} cases, ${String(lint.reduce((n, item) => n + item.problems.length, 0))} problems`,
)
