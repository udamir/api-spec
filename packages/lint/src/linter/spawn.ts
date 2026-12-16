// Starting a worker of the pool as a child process (`pool.ts`): `worker.ts` forked with an IPC channel using structured
// clone ("advanced") serialization, this process's Node flags (not the inspector's) and environment, and its compile
// cache. Loaded with `import()` only when a pool starts, so `node:child_process` stays off the startup path.

import { fork, type ChildProcess } from "node:child_process"
import { getCompileCacheDir } from "node:module"
import { dirname } from "node:path"
import type { PoolWorker, Spawn } from "./pool.ts"

/** The worker module next to this one: `worker.ts` from source (with the `source` condition), `worker.mjs` built. */
export const workerEntry = (url: string): { readonly url: URL; readonly execArgv: readonly string[] } =>
  url.endsWith(".ts")
    ? { url: new URL("./worker.ts", url), execArgv: ["--conditions=source"] }
    : { url: new URL("./worker.mjs", url), execArgv: [] }

const ENTRY = workerEntry(import.meta.url)

/** Node flags of this process a worker inherits: all but the inspector's (one port serves one process). */
export const inheritedFlags = (flags: readonly string[]): string[] =>
  flags.filter((flag) => !/^--(inspect|debug)/.test(flag))

/**
 * A worker's environment: this process's, and `NODE_COMPILE_CACHE` when this process has a compile cache (the command
 * enables one), so a worker loads aspec lint and JavaScript rulesets from the same cache. `directory` is Node's
 * versioned subdirectory (`module.getCompileCacheDir()`); the variable names its parent, as `enableCompileCache` does.
 */
export const workerEnvironment = (environment: NodeJS.ProcessEnv, directory: string | undefined): NodeJS.ProcessEnv =>
  directory === undefined ? environment : { ...environment, NODE_COMPILE_CACHE: dirname(directory) }

const ignoreError = (): void => {
  // a message to a worker that has gone: its `exit` event settles its task
}

/** A child process as a pool worker. */
export const processWorker = (child: ChildProcess): PoolWorker => ({
  send: (message) => {
    if (child.connected) child.send(message, ignoreError)
  },
  on: (event: string, listener: (message?: unknown) => void) => child.on(event, listener),
  terminate: () => child.kill(),
})

/** Starts a worker process (`worker.ts`) and sends it its setup. */
export const spawnWorker: Spawn = (setup) => {
  const worker = processWorker(
    fork(ENTRY.url, [], {
      execArgv: [...inheritedFlags(process.execArgv), ...ENTRY.execArgv],
      env: workerEnvironment(process.env, getCompileCacheDir()),
      serialization: "advanced",
      stdio: ["ignore", "inherit", "inherit", "ipc"],
    }),
  )
  worker.send(setup)
  return worker
}
