// The entry of a chunk worker (`parallel.ts` starts it): builds the chunk of its worker data and posts the output, the
// packed source map's buffers transferred; a failure posts `{ error }`.

import { parentPort, workerData } from "node:worker_threads"
import { errorMessage } from "../../core/index.ts"
import { buildChunk } from "./chunk.ts"
import type { ChunkInput } from "./chunk.ts"

const port = parentPort
if (port !== null) {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the worker data is the ChunkInput parallel.ts wrote
  buildChunk(workerData as ChunkInput).then(
    (output) => {
      const { offsets, spans, table } = output.sourceMap
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- a worker thread has no target origin
      port.postMessage(output, [offsets.buffer, spans.buffer, table.buffer])
    },
    (error: unknown) => {
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- a worker thread has no target origin
      port.postMessage({ error: errorMessage(error) })
    },
  )
}
