// The differential of `patch` against aspec's CLI's `editYaml` (the tests' oracle, `../../test/patch/cli.ts`): for every
// input text, the text written
// again without edits, with random edits, and with random edits under a key-order plan must be identical (the text,
// or the failing edit and its reason). Inputs: the CLI's YAML fixtures, the corpora, the YAML test suite and fuzzed
// texts (`../../test/document/cli-differential-inputs.ts`). Each difference is printed and counted by source and cause
// (`../../test/patch/causes.ts`); the counts are written to `results/patch-differential.json`.
//   node --conditions=source checks/patch-differential.ts [fuzz-iterations] [seed]   (`pnpm patch:differential`)

import { parseDocument } from "@api-spec/yaml"
import { inputs } from "../../test/document/cli-differential-inputs.ts"
import { cause, failureCause } from "../../test/patch/causes.ts"
import { loadEditYaml, viaPatch, type CliEdit, type Outcome, type Plan } from "../../test/patch/cli.ts"
import { edits, planner, random } from "../../test/patch/edits.ts"
import { causeRows, totals as sourceTotals, writeResult } from "../lib/results.ts"

const outcome = (run: () => Outcome): Outcome | string => {
  try {
    return run()
  } catch (error) {
    return `throws ${(error as Error).name}: ${(error as Error).message.split("\n")[0] ?? ""}`
  }
}

const same = (a: Outcome | string, b: Outcome | string): boolean => JSON.stringify(a) === JSON.stringify(b)

/** The first line where two texts differ, with the lines around it. */
const firstDifference = (a: string, b: string): string => {
  const x = a.split("\n")
  const y = b.split("\n")
  let i = 0
  while (i < x.length && x[i] === y[i]) i++
  return `line ${i + 1}: ${JSON.stringify(x.slice(Math.max(0, i - 1), i + 2))} vs ${JSON.stringify(y.slice(Math.max(0, i - 1), i + 2))}`
}

const describe = (a: Outcome | string, b: Outcome | string): string => {
  if (typeof a === "object" && typeof b === "object" && a.ok && b.ok) return firstDifference(a.text, b.text)
  return `${JSON.stringify(a).slice(0, 200)} vs ${JSON.stringify(b).slice(0, 200)}`
}

const main = async (): Promise<void> => {
  const editYaml = await loadEditYaml()
  const iterations = Number(process.argv[2] ?? 2_000)
  const seed = Number(process.argv[3] ?? 1)
  const next = random(seed + 7)
  const counts = new Map<string, number>()
  const totals = new Map<string, number>()
  let total = 0
  let differing = 0
  for (const [name, text] of inputs(iterations, seed)) {
    const doc = parseDocument(text, { jsonModel: true })
    const valid = doc.errors.length === 0 && doc.warnings.length === 0
    const runs: [string, readonly CliEdit[], ((value: unknown) => Plan) | undefined][] = [["none", [], undefined]]
    if (valid && text.length < 400_000) {
      runs.push(["edits", edits(next, doc.data), undefined])
      runs.push(["ordered", edits(next, doc.data), planner(next() < 0.5)])
    }
    for (const [kind, list, plan] of runs) {
      total++
      const source = name.split(":")[0] ?? ""
      totals.set(source, (totals.get(source) ?? 0) + 1)
      const ours = outcome(() => viaPatch(text, list, plan))
      const theirs = outcome(() => editYaml(text, list, plan))
      if (same(ours, theirs)) continue
      differing++
      const reason =
        typeof ours === "object" && typeof theirs === "object" && ours.ok && theirs.ok
          ? cause(ours.text, theirs.text, text)
          : failureCause(text, theirs)
      const key = `${source}\t${reason}`
      counts.set(key, (counts.get(key) ?? 0) + 1)
      process.stdout.write(
        `${name} ${kind} [${reason}] ${JSON.stringify(list).slice(0, 300)}\n  ${describe(ours, theirs).slice(0, 700)}\n`,
      )
    }
  }
  process.stdout.write(`\n${differing} of ${total} runs differ\n`)
  writeResult("patch-differential", {
    iterations,
    seed,
    runs: sourceTotals(totals),
    differing,
    causes: causeRows(counts),
  })
}

await main()
