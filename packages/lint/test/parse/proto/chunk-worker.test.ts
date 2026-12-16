// Runs the chunk worker's entry in this thread: `parentPort` is one end of a `MessageChannel`, so the entry's own code
// is covered (a real worker thread is not instrumented; `parallel.test.ts` starts real ones).

import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { MessageChannel, type MessagePort } from "node:worker_threads"
import { afterAll, afterEach, describe, expect, it, vi } from "vite-plus/test"

const base = realpathSync(mkdtempSync(join(tmpdir(), "aspec-lint-chunk-worker-")))
writeFileSync(join(base, "a.proto"), 'syntax = "proto3";\npackage a;\nmessage A {}\n')

afterAll(() => rmSync(base, { recursive: true, force: true }))

afterEach(() => {
  vi.doUnmock("node:worker_threads")
  vi.resetModules()
})

const mockThread = (parentPort: MessagePort | null, workerData: unknown): void => {
  vi.doMock("node:worker_threads", async (original) => ({
    ...(await original<Record<string, unknown>>()),
    parentPort,
    workerData,
  }))
}

const input = (file: string) => ({
  entry: ["a.proto"],
  own: [["a.proto", file]],
  searched: [base],
  imports: "user",
  allowBuf: true,
})

describe("chunk worker entry", () => {
  it("posts the chunk's output", async () => {
    const { port1, port2 } = new MessageChannel()
    mockThread(port1, input(join(base, "a.proto")))
    const reply = new Promise((resolve) => port2.once("message", resolve))
    await import("../../../src/parse/proto/chunk-worker.ts")
    expect(await reply).toMatchObject({ document: { files: { "a.proto": { package: "a" } } }, order: ["a.proto"] })
    port1.close()
  })

  it("posts the error of a chunk that fails", async () => {
    const { port1, port2 } = new MessageChannel()
    mockThread(port1, input(join(base, "missing.proto")))
    const reply = new Promise((resolve) => port2.once("message", resolve))
    await import("../../../src/parse/proto/chunk-worker.ts")
    expect(await reply).toMatchObject({ error: expect.stringMatching(/ENOENT/) })
    port1.close()
  })

  it("does nothing outside a worker thread", async () => {
    mockThread(null, undefined)
    await expect(import("../../../src/parse/proto/chunk-worker.ts")).resolves.toBeDefined()
  })
})
