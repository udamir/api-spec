// The worker side of the pool: a linter created once from the main thread's options (so the ruleset is loaded and
// compiled once per worker, JavaScript rulesets through the compat module hook of this thread), which lints one task
// per message and replies with the results and the rules used, or `{ failed: true }` (the main thread lints that input
// again to report its error). `null` closes the port, which ends the worker.

import type { MessagePort } from "node:worker_threads"
import { getProp, isString } from "@fast-lint/core"
import { FileLinter } from "./lint.ts"
import type { CacheKeys } from "./result-cache.ts"
import { toInput, toOptions } from "./wire.ts"

/** The port the worker talks through (`parentPort`, or one end of a `MessageChannel` in tests). */
export type ServePort = Pick<MessagePort, "on" | "postMessage" | "close">

const keysOf = (value: unknown): CacheKeys | undefined => {
  const [environment, ruleset, options] = ["environment", "ruleset", "options"].map((key) => getProp(value, key))
  return isString(environment) && isString(ruleset) && isString(options) ? { environment, ruleset, options } : undefined
}

const handle = async (linter: FileLinter, port: ServePort, message: unknown): Promise<void> => {
  if (message === null) {
    port.close()
    return
  }
  const input = toInput(getProp(message, "input"))
  try {
    if (input === undefined) throw new Error("Not a lint input")
    const run = await linter.run(input)
    port.postMessage({ results: run.results, rules: run.rules })
  } catch {
    port.postMessage({ failed: true })
  }
}

/** Serves the tasks of `port` with a linter built from the worker's data (`WorkerSetup`). */
export const serve = (port: ServePort, data: unknown): void => {
  const linter = new FileLinter(toOptions(getProp(data, "options")), keysOf(getProp(data, "keys")))
  let queue = Promise.resolve()
  port.on("message", (message) => {
    queue = queue.then(() => handle(linter, port, message))
  })
}
