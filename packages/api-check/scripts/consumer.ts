// Consumer fixtures (design chapter 16 §16.4.8): `fixtures/consumer` is a third-party package written against the
// public API. It is copied next to the packed packages, type-checked with the lowest and the current supported
// TypeScript, run with Node, and its output compared per entry with `fixtures/consumer/expected.json`: a failing
// fixture of an enforced entry is a breaking change. `--update` accepts the current output.

import { execFileSync } from "node:child_process"
import { cpSync, existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { PACKAGES, type Mode } from "../entries.ts"
import { ROOT, WORK } from "./pack.ts"
import { COMPILERS } from "./types.ts"

export interface ConsumerOutcome {
  /** `typecheck/<compiler>`, `run`, or the entry whose section of the output differs. */
  readonly name: string
  readonly ok: boolean
  readonly output: string
  readonly mode: Mode
}

const FIXTURE = join(ROOT, "fixtures", "consumer")
const EXPECTED = join(FIXTURE, "expected.json")

/** The mode of an output section (an import specifier of a public entry). */
const sectionMode = (specifier: string): Mode => {
  for (const pkg of PACKAGES)
    for (const entry of pkg.entries)
      if (`${pkg.name}${entry.subpath.slice(1)}` === specifier) return entry.mode
  return "enforce"
}

const run = (args: readonly string[], cwd: string): { ok: boolean; output: string } => {
  try {
    return { ok: true, output: execFileSync(process.execPath, args, { cwd, encoding: "utf8", stdio: "pipe" }) }
  } catch (error) {
    const out = error as { stdout?: string; stderr?: string }
    return { ok: false, output: `${out.stdout ?? ""}${out.stderr ?? ""}` }
  }
}

const compareSections = (actual: Record<string, unknown>, update: boolean): ConsumerOutcome[] => {
  if (update || !existsSync(EXPECTED)) writeFileSync(EXPECTED, `${JSON.stringify(actual, null, 2)}\n`)
  const expected = JSON.parse(readFileSync(EXPECTED, "utf8")) as Record<string, unknown>
  const names = [...new Set([...Object.keys(expected), ...Object.keys(actual)])].sort()
  return names.map((name) => {
    const ok = JSON.stringify(actual[name]) === JSON.stringify(expected[name])
    const output = ok ? "" : `expected ${JSON.stringify(expected[name])}\nactual   ${JSON.stringify(actual[name])}`
    return { name, ok, output, mode: sectionMode(name) }
  })
}

/** Type-checks and runs the consumer fixture against the packed packages. */
export const consumerFixtures = (update: boolean): ConsumerOutcome[] => {
  const dir = join(WORK, "consumer")
  cpSync(FIXTURE, dir, { recursive: true })
  const outcomes: ConsumerOutcome[] = Object.entries(COMPILERS).map(([name, tsc]) => ({
    name: `typecheck/${name}`,
    ...run([tsc, "-p", "tsconfig.json"], dir),
    mode: "enforce",
  }))
  const result = run(["src/main.ts"], dir)
  if (!result.ok) return [...outcomes, { name: "run", ...result, mode: "enforce" }]
  return [...outcomes, ...compareSections(JSON.parse(result.output) as Record<string, unknown>, update)]
}
