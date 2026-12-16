// Per-rule profile of a preset (roadmap stage P): every rule function of the compiled ruleset (`create`, `when`,
// `check`, `finalize`, and the visitors, filters and collector hooks of tree rules) is wrapped with a timer, the corpus is linted once to warm
// up and then ROUNDS times, and the rules are listed by their time per round. "outside rules" is the rest of the lint
// (parse, bundle, query walk, model crawl, results); the timers themselves add about 0.1 µs per call.
//
//   node bench/checks/profile-rules.ts <preset> [rounds=3] [top=25] [aspec lint dist entry]
//
// preset: a `--ruleset` value (`aspec:recommended`, `aspec:all`, a file). ASPEC_LINT_CORPUS: the corpus directory.

import { readdirSync } from "node:fs"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { slug, writeResults } from "../lib/results.ts"

const [preset = "aspec:all", roundsArg = "3", topArg = "25", entryArg] = process.argv.slice(2)
const ROUNDS = Number(roundsArg)
const ENTRY = resolve(entryArg ?? join(import.meta.dirname, "../../dist/index.mjs"))
const CORPUS = process.env["ASPEC_LINT_CORPUS"] ?? join(import.meta.dirname, "../../../../../speclint-poc/corpus/cache")

type AnyFunction = (...args: unknown[]) => unknown
interface Ruleset {
  rules: Record<string, Record<string, unknown>>
}
interface Linter {
  lint(input: string): Promise<unknown[]>
  ruleset(): Promise<
    { ruleset: Ruleset; forSource(source: string | null, referenced?: readonly string[]): Ruleset } | undefined
  >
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

type Definition = Record<string, unknown>
const isObject = (value: unknown): value is Definition => typeof value === "object" && value !== null
// every function of a tree rule's definition: its visitors, filters and collector hooks, the visitors of a `kinds` map
// and of the positions of its path trees
const wrapTree = (name: string, definition: Definition): Definition => {
  const out: Definition = { ...definition }
  for (const [key, value] of Object.entries(definition)) {
    if (typeof value === "function") out[key] = timed(name, value as AnyFunction)
    else if (key === "kinds" && isObject(value) && !Array.isArray(value)) out[key] = wrapTree(name, value)
    else if (key === "paths" && isObject(value))
      out[key] = Object.fromEntries(Object.entries(value).map(([family, tree]) => [family, wrapPath(name, tree)]))
  }
  return out
}
const wrapPath = (name: string, tree: unknown): unknown => {
  if (!isObject(tree)) return tree
  const out: Definition = {}
  for (const [key, value] of Object.entries(tree))
    out[key] =
      typeof value === "function"
        ? timed(name, value as AnyFunction)
        : key.startsWith("/")
          ? wrapPath(name, value)
          : value
  return out
}
const wrapRule = (name: string, rule: Definition): Definition => {
  const out = { ...rule }
  for (const key of ["create", "when", "check", "finalize"])
    if (typeof rule[key] === "function") out[key] = timed(name, rule[key] as AnyFunction)
  // native rules run their tree rule (`tree`), tree rules their definition (`rule`)
  for (const key of ["tree", "rule"]) if (isObject(rule[key])) out[key] = wrapTree(name, rule[key])
  return out
}

const loaded = await createLinter({ ruleset: preset, discover: false }).ruleset()
if (loaded === undefined) throw new Error(`no ruleset for ${preset}`)
const timedRulesets = new WeakMap<Ruleset, Ruleset>()
const timedRuleset = (ruleset: Ruleset): Ruleset => {
  let out = timedRulesets.get(ruleset)
  if (out === undefined) {
    const rules = Object.fromEntries(Object.entries(ruleset.rules).map(([name, rule]) => [name, wrapRule(name, rule)]))
    timedRulesets.set(ruleset, (out = { ...ruleset, rules }))
  }
  return out
}
const rules = timedRuleset(loaded.ruleset).rules
// the loaded ruleset (sources, notes) with the timed rules, also the per-document rulesets the linter asks for
// (`forSource`): `createLinter` takes a loaded ruleset as it returns it
const linter = createLinter({
  ruleset: {
    ...loaded,
    ruleset: timedRuleset(loaded.ruleset),
    forSource: (source: string | null, referenced?: readonly string[]) =>
      timedRuleset(loaded.forSource(source, referenced)),
  },
  discover: false,
})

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
