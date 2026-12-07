// The worker side of the pool: a linter created once from the setup the pool sends first (so the ruleset is loaded and
// compiled once per worker, JavaScript rulesets through the compat module hook of this process), which lints one task
// per message and replies with the results and the rules used, or `{ failed: true }` (the calling thread lints that
// input again to report its error). `END` closes the channel, which ends the worker.

import { getProp, isString } from "@api-spec/lint-core"
import { FileLinter } from "./lint.ts"
import { END } from "./pool.ts"
import type { CacheKeys } from "./result-cache.ts"
import { runBody, toInput, toOptions } from "./wire.ts"

/** The channel a worker serves: its process's IPC channel (`processPort`), or a `MessageChannel` port in tests. */
export interface ServePort {
  on(event: "message", listener: (message: unknown) => void): unknown
  postMessage(message: unknown): void
  close(): void
}

/** What `processPort` needs of `process`. */
export type ServeProcess = Pick<NodeJS.Process, "on" | "send" | "disconnect" | "connected">

const keysOf = (value: unknown): CacheKeys | undefined => {
  const [environment, ruleset, options] = ["environment", "ruleset", "options"].map((key) => getProp(value, key))
  return isString(environment) && isString(ruleset) && isString(options) ? { environment, ruleset, options } : undefined
}

const handle = async (linter: FileLinter, port: ServePort, message: unknown): Promise<void> => {
  if (message === END) {
    port.close()
    return
  }
  const input = toInput(getProp(message, "input"))
  try {
    if (input === undefined) throw new Error("Not a lint input")
    const run = await linter.run(input)
    port.postMessage(runBody(run))
  } catch {
    port.postMessage({ failed: true })
  }
}

/** The linter of a worker's setup (`WorkerSetup`): the calling thread's options and cache keys. */
const linterOf = (setup: unknown): FileLinter =>
  new FileLinter(toOptions(getProp(setup, "options")), keysOf(getProp(setup, "keys")))

/** Serves the tasks of `port`: the first message is the setup, every other a task (or `END`), handled in order. */
export const serve = (port: ServePort): void => {
  let linter: FileLinter | undefined
  let queue = Promise.resolve()
  port.on("message", (message) => {
    if (linter === undefined) {
      linter = linterOf(message)
      return
    }
    const current = linter
    queue = queue.then(() => handle(current, port, message))
  })
}

const ignoreError = (): void => {
  // a reply the pool cannot receive any more: it has closed the channel or gone, and lints the task itself
}

/** The IPC channel of a process started by the pool as a port; undefined for a process without one. */
export const processPort = (host: ServeProcess): ServePort | undefined => {
  const { send, disconnect } = host
  if (send === undefined || disconnect === undefined) return undefined
  return {
    on: (event, listener) => host.on(event, listener),
    postMessage: (message) => {
      // a reply after the pool closed the channel has nobody to go to
      if (host.connected) send.call(host, message, ignoreError)
    },
    close: () => {
      disconnect.call(host)
    },
  }
}
