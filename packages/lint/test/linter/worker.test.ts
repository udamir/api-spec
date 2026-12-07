// The worker entry serves the IPC channel of its process (`processPort`); `serve.ts` is mocked so the entry's own code
// is covered without serving this test process's channel. `pool.test.ts` and `files.test.ts` start real workers.

import { afterEach, describe, expect, it, vi } from "vite-plus/test"

afterEach(() => {
  vi.doUnmock("./serve.ts")
  vi.resetModules()
})

const mockServe = (port: unknown) => {
  const serve = vi.fn()
  vi.doMock("../../src/linter/serve.ts", () => ({
    processPort: (host: unknown) => (host === process ? port : undefined),
    serve,
  }))
  return serve
}

describe("worker entry", () => {
  it("serves the channel of its process", async () => {
    const port = { on: vi.fn(), postMessage: vi.fn(), close: vi.fn() }
    const serve = mockServe(port)
    await import("../../src/linter/worker.ts")
    expect(serve).toHaveBeenCalledWith(port)
  })

  it("does nothing in a process without a channel", async () => {
    const serve = mockServe(undefined)
    await import("../../src/linter/worker.ts")
    expect(serve).not.toHaveBeenCalled()
  })
})
