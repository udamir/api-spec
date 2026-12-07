// Building a large module in worker threads (design 02 §2.10): the own files, in build order, are cut into contiguous
// chunks of about equal size, one per worker; each chunk is built with its imports (`chunk.ts`) and the chunks are
// merged into the document of one build (`merge.ts`). A chunk that fails, or chunks that could disagree with one build,
// leave the module to the caller, which builds it in one piece.

import { stat } from "node:fs/promises"
import { Worker } from "node:worker_threads"
import { getProp, isObject, itemAt } from "../../core/index.ts"
import type { BufLintConfig } from "./buf-config.ts"
import type { ChunkInput, ChunkOutput } from "./chunk.ts"
import { protoDocument } from "./document.ts"
import type { ProtoDocument } from "./document.ts"
import type { ProtoIO } from "./io.ts"
import { mergeChunks } from "./merge.ts"
import type { MergedModule } from "./merge.ts"

/** Builds one chunk somewhere: a worker thread by default; rejects when the chunk fails. */
export type ChunkRunner = (input: ChunkInput) => Promise<ChunkOutput>

export interface ChunkOptions {
  /**
   * Threads that may build one module (default 1): a module of several MiB is cut into up to this many chunks built in
   * worker threads and merged into the same document. Only with the file system (no `io`) or a `runChunk`.
   */
  readonly workers?: number
  /** Own bytes per chunk at least (default `MIN_CHUNK_BYTES`): a smaller module is built in one piece. */
  readonly chunkBytes?: number
  /** Builds a chunk instead of a worker thread (tests; with `io`, sizes are text lengths). */
  readonly runChunk?: ChunkRunner
  readonly io?: ProtoIO
  readonly imports?: ChunkInput["imports"]
}

/** Own bytes per chunk below which a module is not split. */
export const MIN_CHUNK_BYTES = 1 << 20

/** The worker module next to this one: `chunk-worker.ts` from source, `proto-chunk-worker.mjs` built. */
export const chunkWorkerEntry = (url: string): { readonly url: URL; readonly execArgv: string[] } =>
  url.endsWith(".ts")
    ? { url: new URL("./chunk-worker.ts", url), execArgv: ["--conditions=source"] }
    : { url: new URL("./proto-chunk-worker.mjs", url), execArgv: [] }

const ENTRY = chunkWorkerEntry(import.meta.url)

/** A worker's reply: the chunk's output, or `{ error }`. */
const isOutput = (value: unknown): value is ChunkOutput => isObject(getProp(value, "document"))

/** Builds a chunk in a new worker thread. */
export const workerRunner: ChunkRunner = (input) =>
  new Promise((resolve, reject) => {
    const worker = new Worker(ENTRY.url, { execArgv: ENTRY.execArgv, workerData: input })
    worker.once("message", (value: unknown) => {
      if (isOutput(value)) resolve(value)
      else reject(new Error(String(getProp(value, "error"))))
      void worker.terminate()
    })
    worker.once("error", reject)
    worker.once("exit", () => reject(new Error("chunk worker exited")))
  })

/** The file sizes of the own files, in order. */
export const fileSizes = (paths: readonly string[]): Promise<number[]> =>
  Promise.all(paths.map(async (path) => (await stat(path)).size))

/** Cuts items into `count` contiguous runs of about equal total size (none empty). */
export const splitBySize = <T>(items: readonly T[], sizes: readonly number[], count: number): T[][] => {
  const total = sizes.reduce((sum, size) => sum + size, 0)
  const chunks: T[][] = []
  let current: T[] = []
  let done = 0
  items.forEach((item, i) => {
    current.push(item)
    done += itemAt(sizes, i)
    const left = items.length - i - 1
    const wanted = count - chunks.length - 1
    if (wanted > 0 && left >= wanted && (done >= (total * (chunks.length + 1)) / count || left === wanted)) {
      chunks.push(current)
      current = []
    }
  })
  chunks.push(current)
  return chunks
}

/** How many chunks a module of `bytes` own bytes is cut into with `workers` threads; 1 means one build. */
export const chunkCount = (workers: number, files: number, bytes: number, chunkBytes = MIN_CHUNK_BYTES): number =>
  Math.max(1, Math.min(Math.floor(workers), files, Math.floor(bytes / Math.max(1, chunkBytes))))

export interface ParallelInput {
  /** The own files in build order: import path and the file it is read from. */
  readonly own: readonly (readonly [string, string])[]
  readonly sizes: readonly number[]
  readonly searched: readonly string[]
  readonly imports: ChunkInput["imports"]
  readonly allowBuf: boolean
  readonly workers: number
  /** Own bytes per chunk at least (default `MIN_CHUNK_BYTES`). */
  readonly chunkBytes?: number
  readonly run?: ChunkRunner
}

/** The module built in chunks and merged; undefined when it is built in one piece (small, failed, could disagree). */
export const buildInChunks = async (input: ParallelInput): Promise<MergedModule | undefined> => {
  const bytes = input.sizes.reduce((sum, size) => sum + size, 0)
  const count = chunkCount(input.workers, input.own.length, bytes, input.chunkBytes)
  if (count < 2) return undefined
  const chunks = splitBySize(
    input.own.map(([importPath]) => importPath),
    input.sizes,
    count,
  )
  const run = input.run ?? workerRunner
  const { own, searched, imports, allowBuf } = input
  try {
    const outputs = await Promise.all(chunks.map((entry) => run({ entry, own, searched, imports, allowBuf })))
    return mergeChunks(chunks, outputs)
  } catch {
    return undefined
  }
}

const textSizes = async (io: ProtoIO, paths: readonly string[]): Promise<number[]> => {
  const sizes: number[] = []
  for (const path of paths) sizes.push((await io.readFile(path)).length)
  return sizes
}

/** What `loadInChunks` needs of a module. */
export interface ChunkedModule {
  /** The own files in build order: import path and file. */
  readonly own: readonly (readonly [string, string])[]
  readonly searched: readonly string[]
  readonly lint: BufLintConfig | undefined
}

/** Whether a module may be built in chunks: workers, several files, and a way to read and build them. */
const mayChunk = (module: ChunkedModule, workers: number, options: ChunkOptions): boolean =>
  workers >= 2 && module.own.length >= 2 && (options.io === undefined || options.runChunk !== undefined)

/** The sizes chunks are cut by: file sizes, or the text lengths through `io`. */
const sizesOf = (paths: readonly string[], io: ProtoIO | undefined): Promise<number[]> =>
  io === undefined ? fileSizes(paths) : textSizes(io, paths)

/** A module's document built in chunks, or undefined when it is built in one piece. */
export const loadInChunks = async (
  module: ChunkedModule,
  options: ChunkOptions,
): Promise<ProtoDocument | undefined> => {
  const workers = options.workers ?? 1
  if (!mayChunk(module, workers, options)) return undefined
  const { chunkBytes, runChunk } = options
  const merged = await buildInChunks({
    own: module.own,
    sizes: await sizesOf(
      module.own.map(([, file]) => file),
      options.io,
    ),
    searched: module.searched,
    imports: options.imports ?? "user",
    allowBuf: module.lint?.allowCommentIgnores ?? true,
    workers,
    ...(chunkBytes === undefined ? {} : { chunkBytes }),
    ...(runChunk === undefined ? {} : { run: runChunk }),
  })
  if (merged === undefined) return undefined
  return protoDocument({
    result: merged,
    sourceMap: merged.sourceMaps,
    files: new Map([...merged.read, ...module.own]),
    own: new Set(module.own.map(([importPath]) => importPath)),
    lint: module.lint,
    directives: merged.directives,
  })
}
