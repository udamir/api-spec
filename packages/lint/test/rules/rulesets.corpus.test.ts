// Differential test on real documents: Spectral 6.17.1 lints each corpus document with `spectral:oas` or
// `spectral:asyncapi`, once with its own functions and once with every function replaced by fast-lint's; the results
// (code, message, path, severity, range) must be identical. Function time is measured per function for both runs.
// A sample runs by default; FAST_LINT_FULL=1 runs every document of the corpus.

import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import {
  CORPUS,
  FULL,
  forSpectral,
  hasCorpus,
  PAIRS,
  spectralCore,
  spectralParsers,
  spectralRulesets,
  swapFunctions,
  type Js,
} from "./oracle.ts"

const SAMPLE = [
  "oas-1forge_com.yaml",
  "oas-azure_com_automation_dscNodeCounts.yaml",
  "oas-o2_cz_mobility.json",
  "oas-gov_bc_ca_open511.yaml",
  "oas-amadeus_com_amadeus_flight_most_traveled_destinations.json",
  "oas-klarna_com_payments.yaml",
  "oas-googleapis_com_cloudiot.yaml",
  "oas-azure_com_network.yaml",
  "aas-v2.6.0-streetlights-kafka.yml",
  "aas-v2.6.0-slack-rtm.yml",
  "aas-v3.0.0-streetlights_mqtt_asyncapi.yml",
  "aas-v3.0.0-adeo_kafka_request_reply_asyncapi.yml",
]

const documents = (): string[] => {
  if (!hasCorpus()) return []
  const all = readdirSync(CORPUS).filter((f) => /^(oas|aas)-.*\.(json|ya?ml)$/.test(f))
  return FULL ? all : SAMPLE.filter((f) => all.includes(f))
}

const NAMES = new Map<Js, string>(Object.entries(PAIRS).map(([name, [oracle]]) => [oracle, name]))

const timed = (times: Map<string, number>, name: string, fn: Js): Js => {
  const wrapped = function (this: unknown, ...args: unknown[]) {
    const started = performance.now()
    try {
      return fn.apply(this, args)
    } finally {
      times.set(name, (times.get(name) ?? 0) + performance.now() - started)
    }
  }
  Object.defineProperty(wrapped, "name", { value: fn.name })
  return Object.assign(wrapped, { validator: fn.validator })
}

const total = (times: Map<string, number>): number => [...times.values()].reduce((a, b) => a + b, 0)

const lint = async (ruleset: Js, file: string): Promise<string[]> => {
  const text = readFileSync(join(CORPUS, file), "utf8")
  const spectral = new spectralCore.Spectral()
  spectral.setRuleset(ruleset)
  const parser = file.endsWith(".json") ? spectralParsers.Json : spectralParsers.Yaml
  const results = await spectral.run(new spectralCore.Document(text, parser, file))
  return results.map((r: Js) =>
    JSON.stringify({ code: r.code, message: r.message, path: r.path, severity: r.severity, range: r.range }),
  )
}

describe.skipIf(documents().length === 0)("spectral:oas and spectral:asyncapi with fast-lint's functions", () => {
  // Spectral runs every corpus document twice (its own functions and ours): 120–160 s on a busy machine, so the
  // timeout leaves room above the default 120 s.
  it("gives Spectral's results on the corpus", async () => {
    const spectralTimes = new Map<string, number>()
    const fastTimes = new Map<string, number>()
    const variants = (definition: Js): [Js, Js] => [
      swapFunctions(definition, (fn) => timed(spectralTimes, NAMES.get(fn)!, fn)),
      swapFunctions(definition, (fn) => {
        const name = NAMES.get(fn)!
        return timed(fastTimes, name, forSpectral(PAIRS[name]![1]))
      }),
    ]
    const oas = variants(spectralRulesets.oas)
    const asyncapi = variants(spectralRulesets.asyncapi)
    let results = 0
    const diffs: string[] = []
    for (const file of documents()) {
      const [expected, actual] = file.startsWith("aas-") ? asyncapi : oas
      const want = await lint(expected, file)
      const got = await lint(actual, file)
      results += want.length
      const missing = want.filter((r) => !got.includes(r))
      const extra = got.filter((r) => !want.includes(r))
      if (missing.length > 0 || extra.length > 0)
        diffs.push(
          `${file}: ${missing.length} missing, ${extra.length} extra\n  - ${missing.slice(0, 3).join("\n  - ")}\n  + ${extra.slice(0, 3).join("\n  + ")}`,
        )
    }
    const slowest = [...spectralTimes.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([name, ms]) => `${name} ${ms.toFixed(0)}/${(fastTimes.get(name) ?? 0).toFixed(0)} ms`)
    console.log(
      `rulesets differential: ${documents().length} documents, ${results} results, ${diffs.length} documents with differences; ` +
        `function time Spectral ${total(spectralTimes).toFixed(0)} ms, fast-lint ${total(fastTimes).toFixed(0)} ms (${slowest.join(", ")})`,
    )
    expect(diffs).toEqual([])
  }, 600_000)
})
