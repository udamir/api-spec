// One benchmark cell in its own process; prints one JSON line.
//
//   node lib/worker.ts throughput <jv|ajv> <schema|document> <warm passes>
//     first: the first pass (compile and validate, cold); warm: each later pass (everything compiled)
//   node lib/worker.ts compile <jv|ajv> <schema|document>
//     ms: compiling every schema of the workload, without validating
//
// The corpus is read and parsed before anything is timed; the tool is imported after it (also untimed).

import { loadWorkload } from "./corpus.ts"
import { subject, type Api, type Tool } from "./validators.ts"

const [mode, tool, api, passesArg = "5"] = process.argv.slice(2) as [string, Tool, Api, string?]

const workloads = loadWorkload()
const run = await subject(tool, api, workloads)

const time = <T>(fn: () => T): [T, number] => {
  const started = performance.now()
  const value = fn()
  return [value, performance.now() - started]
}

if (mode === "compile") {
  const [compiled, ms] = time(() => run.compile())
  process.stdout.write(`${JSON.stringify({ ...compiled, ms })}\n`)
} else {
  const [outcomes, first] = time(() => run.pass())
  const warm: number[] = []
  for (let pass = 0; pass < Number(passesArg); pass++) warm.push(time(() => run.pass())[1])
  const checks = outcomes.valid + outcomes.invalid + outcomes.issues
  process.stdout.write(`${JSON.stringify({ checks, ...outcomes, first, warm })}\n`)
}
