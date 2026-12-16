import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { EventEmitter } from "node:events"
import { MessageChannel, type MessagePort } from "node:worker_threads"
import { afterAll, describe, expect, it } from "vite-plus/test"
import { createLinter } from "../../src/linter/lint.ts"
import { END } from "../../src/linter/pool.ts"
import { resultsDirectory } from "../../src/linter/result-cache.ts"
import { processPort, serve, type ServeProcess } from "../../src/linter/serve.ts"

const base = realpathSync(mkdtempSync(join(tmpdir(), "aspec-lint-serve-")))
writeFileSync(
  join(base, "rules.yaml"),
  "rules:\n  title:\n    given: $.info\n    then:\n      field: title\n      function: truthy\n",
)
writeFileSync(join(base, "a.yaml"), "openapi: 3.0.3\ninfo:\n  version: '1'\n")

afterAll(() => rmSync(base, { recursive: true, force: true }))

const reply = (port: MessagePort, message: unknown): Promise<unknown> =>
  new Promise((resolve) => {
    port.once("message", resolve)
    port.postMessage(message)
  })

describe("serve", () => {
  it("lints each task with one linter and replies with the results and rules", async () => {
    const { port1, port2 } = new MessageChannel()
    serve(port1)
    port2.postMessage({ options: { cwd: base, ruleset: "rules.yaml" } })
    const expected = createLinter({ cwd: base, ruleset: "rules.yaml" })
    const results = await expected.lint("a.yaml")
    expect(await reply(port2, { index: 0, input: "a.yaml" })).toEqual({ results, rules: expected.rules() })
    expect(await reply(port2, { index: 1, input: { document: {} } })).toEqual({ failed: true })
    expect(await reply(port2, { index: 2, input: "none.yaml" })).toEqual({ failed: true })
    const closed = new Promise((resolve) => port2.once("close", resolve))
    port2.postMessage(END)
    await closed
  })

  it("writes cache entries under the keys it is given", async () => {
    const { port1, port2 } = new MessageChannel()
    const keys = { environment: "main", ruleset: "builtin spectral:oas", options: "[]" }
    const cache = join(base, ".cache")
    serve(port1)
    port2.postMessage({ options: { cwd: base, ruleset: "rules.yaml", cache }, keys })
    expect(await reply(port2, { index: 0, input: "a.yaml" })).toHaveProperty("results")
    expect(await reply(port2, { index: 1, input: { file: "a.yaml" } })).toHaveProperty("results")
    port2.close()
    const [entry = ""] = (await import("node:fs")).readdirSync(resultsDirectory(cache))
    const text = (await import("node:fs")).readFileSync(join(resultsDirectory(cache), entry), "utf8")
    expect(text).toContain('"environment":"main"')
  })

  it("talks through the IPC channel of a process, and not after it closed", () => {
    expect(processPort({ on: process.on.bind(process), connected: false })).toBeUndefined()
    expect(processPort({ on: process.on.bind(process), connected: false, send: () => true })).toBeUndefined()
    const sent: unknown[] = []
    const host = Object.assign(new EventEmitter(), {
      connected: true,
      send(message: unknown, callback: (error: Error | null) => void) {
        sent.push(message)
        callback(new Error("the pool has gone"))
        return true
      },
      disconnect() {
        host.connected = false
      },
    })
    const port = processPort(host as unknown as ServeProcess)
    const seen: unknown[] = []
    port?.on("message", (message) => seen.push(message))
    host.emit("message", "task")
    port?.postMessage("reply")
    port?.close()
    port?.postMessage("late")
    expect({ sent, seen, connected: host.connected }).toEqual({ sent: ["reply"], seen: ["task"], connected: false })
  })
})
