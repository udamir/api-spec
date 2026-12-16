// What each parser of the comparison accepts: the YAML test suite score (see `lib/yaml-suite.ts`), the corpus files it
// throws on or reports errors for, and the deepest flow sequence it reads (each depth in a fresh process).
//   node --conditions=source checks/conformance.ts   (`pnpm conformance`)
// Writes `results/conformance.json`.

import { execFileSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { RUNS } from "../lib/conformance-parsers.ts"
import { INPUTS } from "../lib/inputs.ts"
import { writeResult } from "../lib/results.ts"
import { score, suiteCases } from "../lib/yaml-suite.ts"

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

if (import.meta.main) {
  const result = { suite: suite(), corpus: corpus(), depth: depths() }
  console.log(JSON.stringify(result, null, 2))
  writeResult("conformance", result)
}
