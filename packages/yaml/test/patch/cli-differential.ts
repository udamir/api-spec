// The differential of `patch` against aspec's CLI's `editYaml` (`cli.ts`): for every input text, the text written
// again without edits, with random edits, and with random edits under a key-order plan must be identical (the text,
// or the failing edit and its reason). Inputs: the CLI's YAML fixtures, the corpora, the YAML test suite and fuzzed
// texts (`../document/cli-differential-inputs.ts`). Each difference is printed and counted by source and cause.
//   node --conditions=source test/patch/cli-differential.ts [fuzz-iterations] [seed]

import { parseDocument } from "../../src/document/index.ts"
import { cause, failureCause } from "./causes.ts"
import { loadEditYaml, viaPatch, type CliEdit, type Outcome, type Plan } from "./cli.ts"
import { inputs } from "../document/cli-differential-inputs.ts"
import { edits, planner, random } from "./edits.ts"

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
      const key = `${name.split(":")[0]}: ${reason}`
      counts.set(key, (counts.get(key) ?? 0) + 1)
      process.stdout.write(
        `${name} ${kind} [${reason}] ${JSON.stringify(list).slice(0, 300)}\n  ${describe(ours, theirs).slice(0, 700)}\n`,
      )
    }
  }
  process.stdout.write(
    `\n${differing} of ${total} runs differ (${[...totals].map(([k, n]) => `${k} ${n}`).join(", ")})\n`,
  )
  for (const [kind, count] of [...counts].sort((a, b) => a[0].localeCompare(b[0])))
    process.stdout.write(`  ${kind}: ${count}\n`)
}

await main()
