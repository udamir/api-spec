// Runs the worker entry in this thread: `parentPort` is one end of a `MessageChannel`, so the entry's own code is
// covered (a real worker thread is not instrumented). `workers.corpus.test.ts` and `pool.test.ts` start real workers.

import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { MessageChannel, type MessagePort } from "node:worker_threads"
import { afterAll, afterEach, describe, expect, it, vi } from "vite-plus/test"

const base = realpathSync(mkdtempSync(join(tmpdir(), "fast-lint-worker-")))
writeFileSync(
  join(base, "rules.yaml"),
  "rules:\n  title:\n    given: $.info\n    then:\n      field: title\n      function: truthy\n",
)
writeFileSync(join(base, "a.yaml"), "openapi: 3.0.3\ninfo:\n  version: '1'\n")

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

describe("worker entry", () => {
  it("serves the parent port with the worker data", async () => {
    const { port1, port2 } = new MessageChannel()
    mockThread(port1, { options: { cwd: base, ruleset: "rules.yaml" } })
    await import("./worker.ts")
    const reply = new Promise((resolve) => port2.once("message", resolve))
    port2.postMessage({ index: 0, input: "a.yaml" })
    expect(await reply).toMatchObject({ results: [{ code: "title" }] })
    const closed = new Promise((resolve) => port2.once("close", resolve))
    port2.postMessage(null)
    await closed
  })

  it("does nothing outside a worker thread", async () => {
    mockThread(null, undefined)
    await expect(import("./worker.ts")).resolves.toBeDefined()
  })
})
