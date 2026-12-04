// `lintFiles`: several inputs, each input's results in input order. Cache hits are answered first in this thread; the
// rest go to a worker pool when there are enough of them (`workerCount`), else are linted here one by one. A task its
// worker could not finish is linted here, so an input that fails rejects with the same error as a run without workers.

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

/** Documents per worker in `"auto"` mode: below twice this, the documents are linted in this thread. */
export const FILES_PER_WORKER = 12

/** The number of workers: 1 means this thread. */
export const workerCount = (option: LintOptions["workers"], pending: number, parallelism: number): number => {
  const wanted = option === "auto" ? Math.min(parallelism - 1, Math.floor(pending / FILES_PER_WORKER)) : (option ?? 1)
  return Math.max(1, Math.min(Math.floor(wanted), pending))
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

const startPool = async (session: Session, planned: readonly Planned[], spawn?: Spawn): Promise<Pool | undefined> => {
  const options = session.options
  const tasks = planned.flatMap((item, index) =>
    item.hit === undefined && isTransferable(item.input) ? [{ index, input: item.input, weight: item.weight }] : [],
  )
  const size = workerCount(options.workers, tasks.length, availableParallelism())
  if (size < 2 || !transferableOptions(options) || options.signal?.aborted === true) return undefined
  const keys = (await session.store())?.keys
  const ordered: Task[] = tasks
    .sort((a, b) => b.weight - a.weight || a.index - b.index)
    .map(({ index, input }) => ({ index, input }))
  const pool = new Pool(ordered, size, { options: workerOptions(options, keys), keys }, spawn)
  options.signal?.addEventListener("abort", () => pool.close(), { once: true })
  return pool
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
  await session.selection()
  const store = await session.store()
  const planned: Planned[] = []
  for (const input of inputs) planned.push(await planOne(session, store, input))
  const pool = await startPool(session, planned, spawn)
  try {
    for (const [index, item] of planned.entries()) yield await settle(session, item, await pool?.result(index))
  } finally {
    pool?.close()
  }
}
