// What each parser of the comparison accepts: the YAML test suite score (see ../yaml-suite.ts), the corpus files it
// throws on or reports errors for, and the deepest flow sequence it reads (each depth in a fresh process).
//   node --conditions=source test/bench/conformance.ts
// Prints a Markdown report.

import { execFileSync } from "node:child_process"
import { createRequire } from "node:module"
import { fileURLToPath } from "node:url"
import { parse as parseData } from "../../src/index.ts"
import { YamlSyntaxError } from "../../src/scanner/error.ts"
import { score, suiteCases } from "../yaml-suite.ts"
import type { Outcome } from "../yaml-suite.ts"
import { INPUTS } from "./inputs.ts"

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

const suite = (): void => {
  const cases = suiteCases()
  console.log(`\n### YAML test suite (${cases.length} cases)\n`)
  console.log("| Parser | Valid passed | Invalid passed | Threw |\n|---|---|---|---|")
  for (const [name, run] of Object.entries(RUNS)) {
    const result = score(cases, run)
    console.log(
      `| ${name} | ${result.validPassed}/${result.valid} | ${result.invalidPassed}/${result.invalid} | ${result.threw} |`,
    )
  }
}

const corpus = (): void => {
  const texts = INPUTS.find((input) => input.name === "corpus")?.texts() ?? []
  console.log(`\n### Corpus (${texts.length} YAML documents)\n`)
  console.log("| Parser | Throws | Reports an error |\n|---|---|---|")
  for (const [name, run] of Object.entries(RUNS)) {
    let threw = 0
    let errors = 0
    for (const text of texts) {
      try {
        if (run(text).error) errors++
      } catch {
        threw++
      }
    }
    console.log(`| ${name} | ${threw} | ${errors} |`)
  }
}

const DEPTH_PROBE = fileURLToPath(new URL("./depth-probe.ts", import.meta.url))
const DEPTHS = [500, 1_000, 2_000, 5_000, 10_000, 100_000, 1_000_000]

const depths = (): void => {
  console.log("\n### Deepest flow sequence read (`[[[...]]]`, fresh process each, default stack)\n")
  console.log("| Parser | Reads | Fails at |\n|---|---|---|")
  for (const name of Object.keys(RUNS)) {
    let deepest = 0
    let failure = ""
    for (const depth of DEPTHS) {
      const out = execFileSync(
        process.execPath,
        ["--conditions=source", "--max-old-space-size=8192", DEPTH_PROBE, name, String(depth)],
        {
          encoding: "utf8",
        },
      ).trim()
      if (out !== "ok") {
        failure = `${depth.toLocaleString("en")} (${out})`
        break
      }
      deepest = depth
    }
    console.log(`| ${name} | ${deepest.toLocaleString("en")} | ${failure || "-"} |`)
  }
}

export { RUNS }

if (import.meta.main) {
  suite()
  corpus()
  depths()
}
