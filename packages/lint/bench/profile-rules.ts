// Per-rule profile of a preset (roadmap stage P): every rule function of the compiled ruleset (Spectral `then`
// functions; native `create`, `when`, `check`, `finalize`) is wrapped with a timer, the corpus is linted once to warm
// up and then ROUNDS times, and the rules are listed by their time per round. "outside rules" is the rest of the lint
// (parse, bundle, query walk, model crawl, results); the timers themselves add about 0.1 µs per call.
//
//   node bench/profile-rules.ts <preset> [rounds=3] [top=25] [fast-lint dist entry]
//
// preset: a `--ruleset` value (`spectral:oas`, `aspec:all`, a file) or `redocly-recommended`, `redocly-all`,
// `vacuum-owasp` (configuration files written to a temporary directory). FAST_LINT_CORPUS: the corpus directory.

import { mkdtempSync, mkdirSync, readdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { slug, writeResults } from "./results.ts"

const [preset = "aspec:all", roundsArg = "3", topArg = "25", entryArg] = process.argv.slice(2)
const ROUNDS = Number(roundsArg)
const ENTRY = resolve(entryArg ?? join(import.meta.dirname, "../dist/index.mjs"))
const CORPUS = process.env["FAST_LINT_CORPUS"] ?? join(import.meta.dirname, "../../../../speclint-poc/corpus/cache")

const CONFIGS: Readonly<Record<string, readonly [string, string]>> = {
  "redocly-recommended": ["redocly.yaml", "extends: [recommended]\n"],
  "redocly-all": ["redocly.yaml", "extends: [all]\n"],
  "vacuum-owasp": ["vacuum.yaml", "extends: [[vacuum:owasp, all]]\n"],
}

const rulesetValue = (name: string): string => {
  const config = CONFIGS[name]
  if (config === undefined) return name
  const dir = join(mkdtempSync(join(tmpdir(), "fast-lint-profile-")), name)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, config[0]), config[1])
  return join(dir, config[0])
}

type AnyFunction = (...args: unknown[]) => unknown
interface Linter {
  lint(input: string): Promise<unknown[]>
  ruleset(): Promise<{ ruleset: { rules: Record<string, Record<string, unknown>> } } | undefined>
}
const { createLinter } = (await import(pathToFileURL(ENTRY).href)) as {
  createLinter: (options: Record<string, unknown>) => Linter
}

const times = new Map<string, number>()
const calls = new Map<string, number>()

const timed = (name: string, fn: AnyFunction): AnyFunction =>
  Object.assign(function (this: unknown, ...args: unknown[]) {
    const start = performance.now()
    try {
      return fn.apply(this, args)
    } finally {
      times.set(name, (times.get(name) ?? 0) + performance.now() - start)
      calls.set(name, (calls.get(name) ?? 0) + 1)
    }
  }, fn)

const wrapRule = (name: string, rule: Record<string, unknown>): Record<string, unknown> => {
  if (rule["type"] === "native") {
    const out = { ...rule }
    for (const key of ["create", "when", "check", "finalize"])
      if (typeof rule[key] === "function") out[key] = timed(name, rule[key] as AnyFunction)
    return out
  }
  const thens = rule["then"] as Record<string, unknown>[]
  return {
    ...rule,
    // oxlint-disable-next-line unicorn/no-thenable -- the IR names the clauses `then`
    then: thens.map((then) => ({ ...then, function: timed(name, then["function"] as AnyFunction) })),
  }
}

const loaded = await createLinter({ ruleset: rulesetValue(preset), discover: false }).ruleset()
if (loaded === undefined) throw new Error(`no ruleset for ${preset}`)
const compiled = loaded.ruleset
const rules = Object.fromEntries(Object.entries(compiled.rules).map(([name, rule]) => [name, wrapRule(name, rule)]))
// the loaded ruleset (sources, notes) with the timed rules: `createLinter` takes a loaded ruleset as it returns it
const linter = createLinter({ ruleset: { ...loaded, ruleset: { ...compiled, rules } }, discover: false })

const files = readdirSync(CORPUS)
  .filter((name) => /^(oas|aas)-.*\.(ya?ml|json)$/.test(name))
  .sort()
  .map((name) => join(CORPUS, name))

const totals: number[] = []
for (let round = 0; round <= ROUNDS; round++) {
  if (round === 1) {
    times.clear()
    calls.clear()
  }
  const start = performance.now()
  for (const file of files) await linter.lint(file)
  if (round > 0) totals.push(performance.now() - start)
}
const perRound = (ms: number): string => (ms / ROUNDS).toFixed(1).padStart(8)
const total = totals.reduce((a, b) => a + b, 0)
const inRules = [...times.values()].reduce((a, b) => a + b, 0)
const perRoundMs = (ms: number): number => Math.round((ms / ROUNDS) * 10) / 10
writeResults(`profile-rules-${slug(preset)}`, process.argv.slice(2), {
  documents: files.length,
  inRulesMs: perRoundMs(inRules),
  preset,
  rounds: ROUNDS,
  rules: [...times]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, Number(topArg))
    .map(([name, ms]) => ({ calls: Math.round((calls.get(name) ?? 0) / ROUNDS), ms: perRoundMs(ms), rule: name })),
  totalMs: perRoundMs(total),
})
console.log(`${preset}: ${files.length} documents, ${Object.keys(rules).length} rules, ${ROUNDS} warm rounds`)
console.log(
  `total ${perRound(total)} ms/round; in rules ${perRound(inRules)}; outside rules ${perRound(total - inRules)}`,
)
for (const [name, ms] of [...times].sort((a, b) => b[1] - a[1]).slice(0, Number(topArg)))
  console.log(`${perRound(ms)} ms  ${String(Math.round((calls.get(name) ?? 0) / ROUNDS)).padStart(8)} calls  ${name}`)
