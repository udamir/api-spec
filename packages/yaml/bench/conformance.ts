// What each parser of the comparison accepts: the YAML test suite score (see `lib/yaml-suite.ts`), the corpus files it
// throws on or reports errors for, and the deepest flow sequence it reads (each depth in a fresh process).
//   node --conditions=source conformance.ts   (`pnpm conformance`)
// Writes `results/conformance.json`.

import { execFileSync } from "node:child_process"
import { createRequire } from "node:module"
import { fileURLToPath } from "node:url"
import { parse as parseData, YamlSyntaxError } from "@api-spec/yaml"
import { INPUTS } from "./lib/inputs.ts"
import { writeResult } from "./lib/results.ts"
import { score, suiteCases } from "./lib/yaml-suite.ts"
import type { Outcome } from "./lib/yaml-suite.ts"

const require = createRequire(import.meta.url)
const jsYaml = require("js-yaml") as { load: (text: string) => unknown }
const yaml = require("yaml") as { parse: (text: string) => unknown }
const stoplight = require("@stoplight/yaml") as {
  parseWithPointers: (text: string, options: object) => { data: unknown; diagnostics: { severity: number }[] }
}

/** The root `parse`: plain objects, `Map`s where a key is a collection; a `YamlSyntaxError` is an error. */
const rootParse = (text: string): Outcome => {
  try {
    let documents: unknown[]
    try {
      documents = parseData(text, { all: true })
    } catch (error) {
      if (!(error instanceof YamlSyntaxError) || error.code !== "complex-key") throw error
      documents = parseData(text, { all: true, maps: true })
    }
    return { data: documents.length === 1 ? documents[0] : documents, error: false }
  } catch (error) {
    if (error instanceof YamlSyntaxError) return { error: true }
    throw error
  }
}

/** Each parser as the suite sees it: its data, and whether it reported an error (a throw counts as one). */
const RUNS: Record<string, (text: string) => Outcome> = {
  "@api-spec/yaml parse": rootParse,
  "@stoplight/yaml": (text) => {
    const result = stoplight.parseWithPointers(text, { mergeKeys: true, ignoreDuplicateKeys: false, json: true })
    return { data: result.data, error: result.diagnostics.some((d) => d.severity === 0) }
  },
  "js-yaml": (text) => ({ data: jsYaml.load(text), error: false }),
  "yaml (eemeli)": (text) => ({ data: yaml.parse(text), error: false }),
}

const suite = (): object => {
  const cases = suiteCases()
  const rows = Object.entries(RUNS).map(([parser, run]) => {
    const result = score(cases, run)
    return {
      parser,
      valid: result.valid,
      validPassed: result.validPassed,
      invalid: result.invalid,
      invalidPassed: result.invalidPassed,
      threw: result.threw,
    }
  })
  return { cases: cases.length, rows }
}

const corpus = (): object => {
  const texts = INPUTS.find((input) => input.name === "corpus")?.texts() ?? []
  const rows = Object.entries(RUNS).map(([parser, run]) => {
    let threw = 0
    let errors = 0
    for (const text of texts) {
      try {
        if (run(text).error) errors++
      } catch {
        threw++
      }
    }
    return { parser, threw, errors }
  })
  return { documents: texts.length, rows }
}

const DEPTH_PROBE = fileURLToPath(new URL("./depth-probe.ts", import.meta.url))
const DEPTHS = [500, 1_000, 2_000, 5_000, 10_000, 100_000, 1_000_000]

const depths = (): object => {
  const rows = Object.keys(RUNS).map((parser) => {
    let reads = 0
    for (const depth of DEPTHS) {
      const probe = execFileSync(
        process.execPath,
        ["--conditions=source", "--max-old-space-size=8192", DEPTH_PROBE, parser, String(depth)],
        { encoding: "utf8" },
      ).trim()
      if (probe !== "ok") return { parser, reads, failsAt: depth, error: probe }
      reads = depth
    }
    return { parser, reads, failsAt: null, error: null }
  })
  return { probed: DEPTHS, rows }
}

export { RUNS }

if (import.meta.main) {
  const result = { suite: suite(), corpus: corpus(), depth: depths() }
  console.log(JSON.stringify(result, null, 2))
  writeResult("conformance", result)
}
