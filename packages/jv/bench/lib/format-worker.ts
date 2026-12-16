// Time of one format checker on its sample values (lib/format-samples.ts) in a fresh process; prints one JSON line.
//
//   node lib/format-worker.ts <jv|baseline|ajv-formats> <format> [baseline source directory]
//     jv: src/formats.ts of the working tree; baseline: src/formats.ts of another jv revision (extracted by
//     formats.ts); ajv-formats: the "full" format of ajv-formats, called as Ajv calls it (a RegExp is tested)
//
// Per sample set (valid, invalid): a warm-up, then BATCHES batches of CALLS calls over the set; the figure is the
// median batch in nanoseconds per call. `passed` counts the values the checker accepts (a sanity check: every valid
// sample and no invalid one).

import { existsSync } from "node:fs"
import { createRequire } from "node:module"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { SAMPLES } from "./format-samples.ts"

type Check = (value: string) => boolean

interface Formats {
  readonly STRING_FORMATS: ReadonlyMap<string, { readonly check: Check }>
}

const BATCHES = 9
const CALLS = 200_000
const WARM_CALLS = 50_000

const require = createRequire(import.meta.url)
const [tool = "jv", format = "date", baseline = ""] = process.argv.slice(2)

const jvChecker = async (src: string): Promise<Check> => {
  const module = (await import(pathToFileURL(join(src, existsSync(join(src, "formats/formats.ts")) ? "formats/formats.ts" : "formats.ts")).href)) as Formats
  const checker = module.STRING_FORMATS.get(format)
  if (checker === undefined) throw new Error(`no format ${format}`)
  return checker.check
}

const ajvChecker = (): Check => {
  type Definition = RegExp | Check | { validate: RegExp | Check }
  const { fullFormats } = require("ajv-formats/dist/formats") as { fullFormats: Record<string, Definition> }
  const definition = fullFormats[format]
  if (definition === undefined) throw new Error(`no format ${format}`)
  const validate = definition instanceof RegExp || typeof definition === "function" ? definition : definition.validate
  return validate instanceof RegExp ? (value) => validate.test(value) : validate
}

const checkerOf = (): Promise<Check> | Check => {
  if (tool === "jv") return jvChecker(join(import.meta.dirname, "../../src"))
  if (tool === "baseline") return jvChecker(baseline)
  return ajvChecker()
}

const check = await checkerOf()

const median = (values: readonly number[]): number => values.toSorted((a, b) => a - b)[values.length >> 1] ?? 0

const time = (values: readonly string[]): { ns: number; passed: number } => {
  let passed = 0
  for (let i = 0; i < WARM_CALLS; i++) if (check(values[i % values.length] ?? "")) passed++
  const batches: number[] = []
  for (let b = 0; b < BATCHES; b++) {
    const started = performance.now()
    for (let i = 0; i < CALLS; i++) if (check(values[i % values.length] ?? "")) passed++
    batches.push(((performance.now() - started) * 1e6) / CALLS)
  }
  return { ns: median(batches), passed: values.filter((value) => check(value)).length + (passed < 0 ? 1 : 0) }
}

const samples = SAMPLES[format]
if (samples === undefined) throw new Error(`no samples for ${format}`)
const valid = time(samples.valid)
const invalid = time(samples.invalid)
process.stdout.write(
  `${JSON.stringify({ validNs: valid.ns, invalidNs: invalid.ns, validPassed: valid.passed, invalidPassed: invalid.passed })}\n`,
)
