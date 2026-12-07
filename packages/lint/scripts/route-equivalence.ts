// Gate `route equivalence` (design chapter 16 §16.8.2, stage T4): a ruleset linted on the corpus with `--engine
// fallback` (every Spectral rule on the query automaton) and `tree` (certified rules on the tree route) gives identical
// results, document by document, in order. Each engine runs in a process of its own, because custom functions may
// keep state across documents (IBM's `ibm-no-circular-refs` reports each `$ref` value once per process).
//
//   node --conditions=source scripts/route-equivalence.ts <ruleset> [filter]
//
// FAST_LINT_CORPUS: the corpus directory; ASPEC_CORPUS_HOOKS=1 installs the third-party suites' module shims (IBM,
// Azure).

import { spawnSync } from "node:child_process"
import { existsSync, readdirSync } from "node:fs"
import { join, resolve } from "node:path"
import { createLinter, type EngineChoice } from "../src/linter/index.ts"
import { installCorpusHooks } from "../test/config/support/corpus-hooks.ts"

const CORPUS = process.env["FAST_LINT_CORPUS"] ?? resolve(import.meta.dirname, "../../../../speclint-poc/corpus/cache")
const args = process.argv.slice(2)

const files = (filter: string | undefined): string[] =>
  existsSync(CORPUS)
    ? readdirSync(CORPUS)
        .filter(
          (name) =>
            /^(oas|aas)-.*\.(ya?ml|json)$/.test(name) && (filter === undefined || new RegExp(filter).test(name)),
        )
        .sort()
        .map((name) => join(CORPUS, name))
    : []

/** The child: one engine, every document, one JSON line per document (its results). */
const child = async (engine: EngineChoice, ruleset: string, filter: string | undefined): Promise<void> => {
  if (process.env["ASPEC_CORPUS_HOOKS"] === "1") installCorpusHooks()
  const linter = createLinter({ ruleset, discover: false, engine })
  for (const file of files(filter))
    process.stdout.write(`${JSON.stringify((await linter.lint(file)).map((r) => JSON.stringify(r)))}\n`)
}

const run = (engine: EngineChoice, ruleset: string, filter: string | undefined): string[][] => {
  const out = spawnSync(
    process.execPath,
    [
      "--conditions=source",
      import.meta.filename,
      "--child",
      engine,
      ruleset,
      ...(filter === undefined ? [] : [filter]),
    ],
    { encoding: "utf8", maxBuffer: 1 << 30 },
  )
  if (out.status !== 0) throw new Error(`${engine}: ${out.stderr}`)
  return out.stdout
    .trim()
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as string[])
}

const main = (ruleset: string, filter: string | undefined): number => {
  const list = files(filter)
  const fallback = run("fallback", ruleset, filter)
  const auto = run("tree", ruleset, filter)
  let results = 0
  let failures = 0
  list.forEach((file, i) => {
    const expected = fallback[i] ?? []
    const got = auto[i] ?? []
    results += expected.length
    if (expected.length === got.length && expected.every((line, j) => line === got[j])) return
    failures++
    const seen = new Set(got)
    const wanted = new Set(expected)
    console.log(`${file}: fallback ${expected.length}, tree ${got.length}`)
    for (const line of expected.filter((e) => !seen.has(e)).slice(0, 3)) console.log(`  - ${line}`)
    for (const line of got.filter((g) => !wanted.has(g)).slice(0, 3)) console.log(`  + ${line}`)
  })
  console.log(
    `route equivalence ${ruleset}: ${list.length} documents, ${results} results, ${failures} with differences`,
  )
  return failures
}

if (args[0] === "--child") await child(args[1] as EngineChoice, args[2] ?? "", args[3])
else process.exitCode = main(args[0] ?? "spectral:oas", args[1]) > 0 ? 1 : 0
