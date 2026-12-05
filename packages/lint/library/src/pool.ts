// The worker pool of `lintFiles` (design 02 §2.10, review R-11, R-46, D-48): worker processes that each load the
// ruleset once and lint whole inputs (one unit is never split), fed one task at a time, largest first. A worker that
// fails or exits loses only its current task, which the caller lints again in its own thread; the order of results is
// the caller's. Processes, not threads: the isolates of one process share V8's platform threads (garbage collection,
// optimizing compiles), so threads slow each other down (the largest document: 542 ms next to one other worker,
// 1,164 ms next to thirteen); processes do not. Starting one is `spawn.ts`, loaded only when a pool starts.

import type { CacheKeys, Run } from "./result-cache.ts"
import type { LintInput, LintOptions } from "./types.ts"
import { toRun } from "./wire.ts"

/** One input to lint; `index` is its place in the caller's order. */
export interface Task {
  readonly index: number
  readonly input: LintInput
}

/** What every worker starts with: the serializable options and the main thread's cache keys. */
export interface WorkerSetup {
  readonly options: LintOptions
  readonly keys: CacheKeys | undefined
}

/** What the pool sends a worker: its setup first, then tasks, then `END` when there is no task left. */
export type ToWorker = WorkerSetup | Task | typeof END

/** The last message to a worker: it closes its channel and exits. */
export const END = "end"

/** A worker as the pool uses it. */
export interface PoolWorker {
  send(message: ToWorker): void
  on(event: "message", listener: (message: unknown) => void): unknown
  on(event: "error" | "exit", listener: () => void): unknown
  terminate(): unknown
}

/** Starts a worker with its setup (`spawn.ts`: a child process). */
export type Spawn = (setup: WorkerSetup) => PoolWorker

/** A worker's reply: a run, or undefined for a failed task (or a message of any other shape). */
const runOf = toRun

export class Pool {
  readonly #queue: Task[]
  readonly #settlers = new Map<number, (run: Run | undefined) => void>()
  readonly #replies = new Map<number, Promise<Run | undefined>>()
  readonly #workers = new Set<PoolWorker>()
  readonly #current = new Map<PoolWorker, number>()

  /** Starts `size` workers on `tasks`, in the order given. */
  constructor(tasks: readonly Task[], size: number, setup: WorkerSetup, spawn: Spawn) {
    this.#queue = [...tasks]
    for (const { index } of tasks)
      this.#replies.set(index, new Promise((resolve) => this.#settlers.set(index, resolve)))
    for (let i = 0; i < size; i++) this.#start(spawn(setup))
  }

  /** The run of a task; undefined when it is not a task of the pool or its worker failed. */
  result(index: number): Promise<Run | undefined> {
    return this.#replies.get(index) ?? Promise.resolve(undefined)
  }

  /** Stops every worker; tasks without a reply yet resolve to undefined. */
  close(): void {
    for (const worker of this.#workers) void worker.terminate()
    this.#workers.clear()
    this.#failAll()
  }

  #start(worker: PoolWorker): void {
    this.#workers.add(worker)
    worker.on("message", (value) => {
      this.#reply(worker, value)
    })
    worker.on("error", () => {
      this.#lost(worker)
    })
    worker.on("exit", () => {
      this.#lost(worker)
    })
    this.#next(worker)
  }

  #next(worker: PoolWorker): void {
    const task = this.#queue.shift()
    if (task === undefined) {
      this.#current.delete(worker)
      worker.send(END)
      return
    }
    this.#current.set(worker, task.index)
    worker.send(task)
  }

  #reply(worker: PoolWorker, value: unknown): void {
    const index = this.#current.get(worker)
    if (index === undefined) return
    this.#settle(index, runOf(value))
    this.#next(worker)
  }

  #lost(worker: PoolWorker): void {
    if (!this.#workers.delete(worker)) return
    const index = this.#current.get(worker)
    this.#current.delete(worker)
    if (index !== undefined) this.#settle(index, undefined)
    if (this.#workers.size === 0) this.#failAll()
  }

  #failAll(): void {
    this.#queue.length = 0
    for (const index of this.#settlers.keys()) this.#settle(index, undefined)
  }

  #settle(index: number, run: Run | undefined): void {
    this.#settlers.get(index)?.(run)
    this.#settlers.delete(index)
  }
}
