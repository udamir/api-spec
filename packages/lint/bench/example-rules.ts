// The example rules alone (stage TX): the corpus linted warm with only the example rules of `aspec:all`, on the
// tree engine, as their tree-rule ports (`port`) or as their v1 rules through the v1 adapter (`adapter`, the
// implementation before TX), or with one trivial rule (`floor`: parse, bundle, walk and results without the example
// rules). With `preset`, every rule of the preset runs and only the example rules change between `port` and
// `adapter`. Run each variant in its own process and interleave them (the skill's fresh-process A/B).
//
//   node --conditions=source bench/example-rules.ts <port|adapter|floor> [rounds=5] [examples|preset]
//
// ASPEC_LINT_CORPUS: the corpus directory.

import { readdirSync } from "node:fs"
import { join, resolve } from "node:path"
import type { Rule } from "../src/core/index.ts"
import { asLoaded, createLinter } from "../src/linter/index.ts"
import { slug, writeResults } from "./lib/results.ts"

const [variant = "port", roundsArg = "5", scope = "examples"] = process.argv.slice(2)
const CORPUS = process.env["ASPEC_LINT_CORPUS"] ?? resolve(import.meta.dirname, "../../../../speclint-poc/corpus/cache")
const EXAMPLES = /^(valid-(schema|media)-example|no-invalid-(schema|media-type|parameter)-examples)$/
const FLOOR = "no-server-example.com"

const PRESET = "aspec:all"

const loaded = await createLinter({ ruleset: PRESET, discover: false }).ruleset()
if (loaded === undefined) throw new Error(`no ruleset for ${PRESET}`)
const all = loaded.ruleset.rules
/** The rule without its tree-rule port: the tree engine runs its v1 rule through the v1 adapter. */
const adapted = (rule: Rule): Rule => {
  if (rule.type !== "native") return rule
  const { tree: _port, ...v1 } = rule
  return v1
}
const kept = Object.entries(all).filter(([name]) =>
  variant === "floor" ? name === FLOOR : scope === "preset" || EXAMPLES.test(name),
)
const rules = Object.fromEntries(
  kept.map(([name, rule]) => [name, variant === "adapter" && EXAMPLES.test(name) ? adapted(rule) : rule]),
)
const linter = createLinter({ ruleset: asLoaded({ ...loaded.ruleset, rules }), discover: false })

const files = readdirSync(CORPUS)
  .filter((name) => /^(oas|aas)-.*\.(ya?ml|json)$/.test(name))
  .sort()
  .map((name) => join(CORPUS, name))
const rounds: number[] = []
let results = 0
for (let round = 0; round <= Number(roundsArg); round++) {
  const start = performance.now()
  results = 0
  for (const file of files) results += (await linter.lint(file)).length
  if (round > 0) rounds.push(performance.now() - start)
}
rounds.sort((a, b) => a - b)
writeResults(`example-rules-${slug(variant)}-${slug(scope)}`, process.argv.slice(2), {
  documents: files.length,
  results,
  roundsMs: rounds.map((ms) => Math.round(ms * 10) / 10),
  rules: Object.keys(rules).length,
})
console.log(
  `${variant}: ${Object.keys(rules).length} rules, ${files.length} documents, ${results} results, ` +
    `min ${rounds[0]?.toFixed(0)} median ${rounds[rounds.length >> 1]?.toFixed(0)} ms per round`,
)
