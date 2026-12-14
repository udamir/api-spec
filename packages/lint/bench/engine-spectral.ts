// Times Spectral and the engine on the corpus with the same rules and functions (`spectral:oas` / `spectral:asyncapi`,
// every rule enabled), one variant per process:
//   node --conditions=source bench/engine-spectral.ts spectral|engine [name filter]
// Each document is parsed and linted (Spectral: `Document` + `Spectral#run`; engine: adapters + resolver + `lint`).
// NOOP=1 replaces every rule function with one that reports nothing, to time everything but the functions.

import { readdirSync, readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { join } from "node:path"
import { engineRun, spectralRun, SpectralRuleset, type SpectralRulesetInstance } from "../test/engine/spectral.ts"
import { slug, writeResults } from "./results.ts"

const require = createRequire(import.meta.url)
const { oas, asyncapi } = require("@stoplight/spectral-rulesets") as Record<string, unknown>
const CORPUS =
  process.env["FAST_LINT_CORPUS"] ?? "/Users/damiryusipov/devProjects/jsProjects/github/speclint-poc/corpus/cache"
const [variant = "engine", filter = ""] = process.argv.slice(2)

const names = [
  ...readdirSync(CORPUS).filter((name) => /\.(ya?ml|json)$/.test(name)),
  "multi/oas-box_com/openapi.json",
  "multi/oas-twilio_com_api/openapi.yaml",
].filter((name) => name.includes(filter))

const rulesets: Record<string, SpectralRulesetInstance> = {
  oas: new SpectralRuleset({ extends: [[oas, "all"]] }),
  asyncapi: new SpectralRuleset({ extends: [[asyncapi, "all"]] }),
}

const noop = Object.defineProperty(() => undefined, "name", { value: "noop" })
if (process.env["NOOP"] === "1")
  for (const ruleset of Object.values(rulesets))
    for (const rule of Object.values(ruleset.rules))
      // oxlint-disable-next-line unicorn/no-thenable -- Spectral's Rule names its clauses `then`
      rule.then = rule.then.map((clause) => ({ ...clause, function: noop }))

let total = 0
let results = 0
const start = performance.now()
for (const name of names) {
  const source = join(CORPUS, name)
  const text = readFileSync(source, "utf8")
  const ruleset = rulesets[name.includes("aas-") ? "asyncapi" : "oas"] as SpectralRulesetInstance
  const t = performance.now()
  const out = variant === "spectral" ? await spectralRun(ruleset, text, source) : await engineRun(ruleset, text, source)
  const ms = performance.now() - t
  total += ms
  results += out.length
  if (process.env["VERBOSE"] === "1") console.log(`${name}\t${ms.toFixed(1)} ms\t${out.length}`)
}
writeResults(
  `engine-spectral-${slug(variant)}${process.env["NOOP"] === "1" ? "-noop" : ""}${filter === "" ? "" : `-${slug(filter)}`}`,
  process.argv.slice(2),
  {
    documents: names.length,
    lintMs: Math.round(total),
    noop: process.env["NOOP"] === "1",
    results,
    wallMs: Math.round(performance.now() - start),
  },
)
console.log(
  `${variant}: ${names.length} documents, ${results} results, ${total.toFixed(0)} ms in lint calls, ${(performance.now() - start).toFixed(0)} ms wall`,
)
