// `lintFiles`: several inputs, each input's results in input order. Cache hits are answered first in this thread; the
// rest go to a pool of worker processes when there is enough work (`workerCount`), else are linted here one by one. A
// task its worker could not finish is linted here, so an input that fails rejects with the same error as a run without
// workers.

import { stat } from "node:fs/promises"
import { availableParallelism } from "node:os"
import { inputPath } from "./input.ts"
import { Pool, type Spawn, type Task } from "./pool.ts"
import type { CacheKeys, Probe, ResultStore, Run } from "./result-cache.ts"
import type { LintInput, LintOptions, Result, RuleInfo } from "./types.ts"

/** What `lintFiles` needs of the linter (`FileLinter`). */
export interface Session {
  readonly options: LintOptions
  selection(): Promise<unknown>
  store(): Promise<ResultStore | undefined>
  probe(store: ResultStore, input: LintInput): Promise<Probe | undefined>
  run(input: LintInput): Promise<Run>
  remember(infos: readonly RuleInfo[]): void
  /** Records a run not made by `run` (a cache hit, a worker's): what it used of the ignore files. */
  account(input: LintInput, run: Run): void
}

/** The inputs left for workers: how many, and the bytes of their entry documents. */
export interface Work {
  readonly count: number
  readonly bytes: number
}

/**
 * Entry-document bytes per worker in `"auto"` mode: a worker process costs 60-100 ms and 130-150 ms of CPU to start
 * (modules and ruleset) and runs cold code, so it pays off from about a mebibyte of documents (48 documents of 1 MB in
 * all: fastest in this thread; 2.7 MB: 2 workers -14%; 4.9 MB in 5 documents: 4 workers -27%).
 */
export const BYTES_PER_WORKER = 1 << 20

/**
 * The number of workers: 1 means this thread. `"auto"`: one per `BYTES_PER_WORKER`, at most half the available
 * parallelism (a worker process keeps about two cores busy: its thread and V8's garbage collection and compiler
 * threads; on 15 cores 6-8 workers are the fastest on every measured set, 10 are slower).
 */
export const workerCount = (option: LintOptions["workers"], work: Work, parallelism: number): number => {
  const wanted =
    option === "auto" ? Math.min(Math.floor(parallelism / 2), Math.floor(work.bytes / BYTES_PER_WORKER)) : (option ?? 1)
  return Math.max(1, Math.min(Math.floor(wanted), work.count))
}

interface Planned {
  readonly input: LintInput
  readonly hit: Run | undefined
  /** Size of the entry document, to start the largest first. */
  readonly weight: number
}

const sizeOf = async (input: LintInput, options: LintOptions): Promise<number> => {
  if (typeof input === "object" && "text" in input) return input.text.length
  const path = inputPath(input, options)
  if (path === undefined) return 0
  try {
    return (await stat(path)).size
  } catch {
    return 0
  }
}

const lookup = async (session: Session, store: ResultStore, input: LintInput): Promise<Planned | undefined> => {
  const probe = await session.probe(store, input)
  return probe === undefined ? undefined : { input, hit: await store.read(probe), weight: probe.text.length }
}

const planOne = async (session: Session, store: ResultStore | undefined, input: LintInput): Promise<Planned> =>
  (store === undefined ? undefined : await lookup(session, store, input)) ?? {
    input,
    hit: undefined,
    weight: await sizeOf(input, session.options),
  }

/** Inputs a worker can receive: a parsed document cannot cross threads. */
const isTransferable = (input: LintInput): boolean => typeof input === "string" || !("document" in input)

/** Options a worker can be started with: a ruleset object, custom loader IO or built-ins cannot cross threads. */
const transferableOptions = (options: LintOptions): boolean =>
  typeof options.ruleset !== "object" && options.loader?.io === undefined && options.loader?.builtins === undefined

/** The serializable options of a worker: no signal, no cache without keys. */
export const workerOptions = (options: LintOptions, keys: CacheKeys | undefined): LintOptions => {
  const { signal: _signal, cache, workers: _workers, loader, ...rest } = options
  return {
    ...rest,
    ...(cache === undefined || keys === undefined ? {} : { cache }),
    ...(loader === undefined ? {} : { loader: { ...loader } }),
  }
}

/** A pool for the inputs workers can take, when there is enough work; worker processes start with `spawn.ts`. */
const startPool = async (
  session: Session,
  planned: readonly Planned[],
  keys: CacheKeys | undefined,
  spawn?: Spawn,
): Promise<Pool | undefined> => {
  const options = session.options
  const tasks = planned.flatMap((item, index) =>
    item.hit === undefined && isTransferable(item.input) ? [{ index, input: item.input, weight: item.weight }] : [],
  )
  const bytes = tasks.reduce((sum, task) => sum + task.weight, 0)
  const size = workerCount(options.workers, { count: tasks.length, bytes }, availableParallelism())
  if (size < 2 || !transferableOptions(options)) return undefined
  const start = spawn ?? (await import("./spawn.ts")).spawnWorker
  if (options.signal?.aborted === true) return undefined
  const ordered: Task[] = tasks
    .sort((a, b) => b.weight - a.weight || a.index - b.index)
    .map(({ index, input }) => ({ index, input }))
  const pool = new Pool(ordered, size, { options: workerOptions(options, keys), keys }, start)
  options.signal?.addEventListener("abort", () => pool.close(), { once: true })
  return pool
}

const plan = async (
  session: Session,
  store: ResultStore | undefined,
  inputs: readonly LintInput[],
): Promise<Planned[]> => {
  const planned: Planned[] = []
  for (const input of inputs) planned.push(await planOne(session, store, input))
  return planned
}

/** The plan and the pool; the pool is undefined when the inputs are linted in this thread. */
interface Started {
  readonly planned: readonly Planned[]
  readonly pool: Pool | undefined
}

/**
 * Without a result cache no input is a hit and workers need no cache keys, so they start before this thread loads the
 * ruleset (each worker loads its own meanwhile; two workers on tiny documents: 147 → 130 ms). Undefined with a result
 * cache.
 */
const startEarly = async (
  session: Session,
  inputs: readonly LintInput[],
  spawn?: Spawn,
): Promise<Started | undefined> => {
  if (session.options.cache !== undefined) return undefined
  const planned = await plan(session, undefined, inputs)
  return { planned, pool: await startPool(session, planned, undefined, spawn) }
}

/** With a result cache: the hits, then a pool for the rest. */
const startAfterLookup = async (session: Session, inputs: readonly LintInput[], spawn?: Spawn): Promise<Started> => {
  const store = await session.store()
  const planned = await plan(session, store, inputs)
  return { planned, pool: await startPool(session, planned, store?.keys, spawn) }
}

const settle = async (session: Session, item: Planned, run: Run | undefined): Promise<Result[]> => {
  const done = item.hit ?? run
  if (done === undefined) return (await session.run(item.input)).results
  session.remember(done.rules)
  session.account(item.input, done)
  return done.results
}

/** Lints the inputs; yields each input's results in input order. */
export async function* lintMany(
  session: Session,
  inputs: readonly LintInput[],
  spawn?: Spawn,
): AsyncGenerator<Result[], void, undefined> {
  let started: Started | undefined = await startEarly(session, inputs, spawn)
  try {
    await session.selection()
    started ??= await startAfterLookup(session, inputs, spawn)
    const { planned, pool } = started
    for (const [index, item] of planned.entries()) yield await settle(session, item, await pool?.result(index))
  } finally {
    started?.pool?.close()
  }
}
