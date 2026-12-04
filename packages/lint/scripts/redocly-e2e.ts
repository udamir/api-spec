// `redocly.yaml` end to end: a configuration that extends one of Redocly's presets, linted through the fast-lint
// library and by Redocly CLI 2.87.0 (`fast-lint-bench`), compared by rule, file, pointer and message (distinct
// problems on both sides). The corpus documents and the Box and Twilio splits.
//
//   node --conditions=source scripts/redocly-e2e.ts [recommended|all ...]

import { spawnSync } from "node:child_process"
import { mkdtempSync, readdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { lint } from "../packages/fast-lint/src/index.ts"

const CORPUS =
  process.env["FAST_LINT_CORPUS"] ?? "/Users/damiryusipov/devProjects/jsProjects/github/speclint-poc/corpus/cache"
const REDOCLY = resolve(import.meta.dirname, "../../fast-lint-bench/node_modules/.bin/redocly")
const SPLITS = ["multi/oas-box_com/openapi.json", "multi/oas-twilio_com_api/openapi.yaml"]

const files = [
  ...readdirSync(CORPUS)
    .filter((name) => /\.(ya?ml|json)$/.test(name))
    .map((name) => join(CORPUS, name)),
  ...SPLITS.map((name) => join(CORPUS, name)),
]

interface Problem {
  readonly rule: string
  readonly file: string
  readonly pointer: string
  readonly message: string
}

const escape = (segment: string | number): string => String(segment).replaceAll("~", "~0").replaceAll("/", "~1")
const key = (problem: Problem): string =>
  `${problem.rule}\u0000${problem.file}\u0000${problem.pointer}\u0000${problem.message}`

const normalPointer = (pointer: string): string =>
  `#/${pointer
    .replace(/^#\/?/, "")
    .split("/")
    .filter((segment) => segment !== "")
    .map((segment) => escape(decodeURIComponent(segment).replaceAll("~1", "/").replaceAll("~0", "~")))
    .join("/")}`

const jsonValues = (text: string): unknown[] => {
  const values: unknown[] = []
  let depth = 0
  let start = -1
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch === "\\") i++
      else if (ch === '"') quoted = false
    } else if (ch === '"') quoted = true
    else if (ch === "{") {
      if (depth++ === 0) start = i
    } else if (ch === "}" && --depth === 0) values.push(JSON.parse(text.slice(start, i + 1)))
  }
  return values
}

interface RedoclyJson {
  readonly problems?: readonly {
    readonly ruleId: string
    readonly message: string
    readonly location: readonly { readonly source: { readonly ref: string }; readonly pointer?: string }[]
  }[]
}

const redocly = (config: string, cwd: string): Problem[] => {
  const problems: Problem[] = []
  for (const file of files) {
    const run = spawnSync(
      REDOCLY,
      ["lint", "--format", "json", "--max-problems", "10000000", "--config", config, file],
      {
        cwd,
        env: { ...process.env, REDOCLY_TELEMETRY: "off", REDOCLY_SUPPRESS_UPDATE_NOTICE: "true", NO_COLOR: "1" },
        encoding: "utf8",
        maxBuffer: 1 << 30,
      },
    )
    for (const json of jsonValues(run.stdout) as RedoclyJson[])
      for (const problem of json.problems ?? []) {
        const location = problem.location[0]
        if (location !== undefined)
          problems.push({
            rule: problem.ruleId,
            file: resolve(cwd, location.source.ref),
            pointer: normalPointer(location.pointer ?? "#/"),
            message: problem.message,
          })
      }
  }
  return problems
}

const fastLint = async (config: string): Promise<Problem[]> => {
  const problems: Problem[] = []
  for (const file of files)
    for (const result of await lint(file, { ruleset: config }))
      problems.push({
        rule: result.code,
        file: result.source ?? file,
        pointer: `#/${result.path.map(escape).join("/")}`,
        message: result.message,
      })
  return problems
}

const distinct = (problems: readonly Problem[]): Map<string, Problem> => new Map(problems.map((p) => [key(p), p]))

for (const preset of process.argv.slice(2).length > 0 ? process.argv.slice(2) : ["recommended", "all"]) {
  const dir = mkdtempSync(join(tmpdir(), "fl-e2e-"))
  const config = join(dir, "redocly.yaml")
  writeFileSync(config, `extends:\n  - ${preset}\n`)
  const expected = redocly(config, dir)
  const actual = await fastLint(config)
  const want = distinct(expected)
  const got = distinct(actual)
  const missing = [...want.values()].filter((problem) => !got.has(key(problem)))
  const extra = [...got.values()].filter((problem) => !want.has(key(problem)))
  console.log(
    `preset ${preset}: documents ${files.length}; Redocly ${want.size} distinct, fast-lint ${got.size} distinct, matched ${want.size - missing.length}, missing ${missing.length}, extra ${extra.length}`,
  )
  const rules = [...new Set([...missing, ...extra].map((problem) => problem.rule))].sort()
  for (const rule of rules)
    console.log(
      `  ${rule}: missing ${missing.filter((p) => p.rule === rule).length}, extra ${extra.filter((p) => p.rule === rule).length}`,
    )
  for (const problem of missing)
    console.log(`- ${problem.rule} ${problem.file.replace(CORPUS, "")}${problem.pointer} ${problem.message}`)
  for (const problem of extra)
    console.log(`+ ${problem.rule} ${problem.file.replace(CORPUS, "")}${problem.pointer} ${problem.message}`)
}
