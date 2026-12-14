// The cells of the corpus benchmarks: jv and Ajv, each through the standalone-schema API and the document API.

import { loadWorkload } from "./corpus.ts"
import type { Cell } from "./runner.ts"

export const SUBJECTS = [
  ["jv", "schema"],
  ["ajv", "schema"],
  ["jv", "document"],
  ["ajv", "document"],
] as const

export const cellsOf = (mode: "throughput" | "compile", extra: readonly string[] = []): Cell[] =>
  SUBJECTS.map(([tool, api]) => ({ id: `${tool}-${api}`, args: ["lib/worker.ts", mode, tool, api, ...extra] }))

/** What the corpus holds, or undefined without a corpus. */
export const corpusSummary = (): { documents: number; checks: number; standaloneChecks: number } | undefined => {
  const workloads = loadWorkload()
  if (workloads.length === 0) return undefined
  const checks = workloads.flatMap((w) => w.checks)
  return {
    documents: workloads.length,
    checks: checks.length,
    standaloneChecks: checks.filter((check) => check.standalone).length,
  }
}
