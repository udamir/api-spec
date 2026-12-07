// Worker processes: the module, flags and environment a worker starts with, the child-process adapter, and a real
// worker that lints a task and exits after END.

import type { ChildProcess } from "node:child_process"
import { EventEmitter } from "node:events"
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, describe, expect, it } from "vite-plus/test"
import { END } from "../../src/linter/pool.ts"
import { inheritedFlags, processWorker, spawnWorker, workerEntry, workerEnvironment } from "../../src/linter/spawn.ts"

describe("worker processes", () => {
  it("starts the worker module next to the spawning module", () => {
    expect(workerEntry("file:///p/src/pool.ts")).toEqual({
      url: new URL("file:///p/src/worker.ts"),
      execArgv: ["--conditions=source"],
    })
    expect(workerEntry("file:///p/dist/index.mjs")).toEqual({ url: new URL("file:///p/dist/worker.mjs"), execArgv: [] })
  })

  const base = realpathSync(mkdtempSync(join(tmpdir(), "fast-lint-pool-")))
  writeFileSync(
    join(base, "rules.yaml"),
    "rules:\n  title:\n    given: $.info\n    then:\n      field: title\n      function: truthy\n",
  )
  writeFileSync(join(base, "a.yaml"), "openapi: 3.0.3\ninfo:\n  version: '1'\n")
  afterAll(() => rmSync(base, { recursive: true, force: true }))

  it("inherits Node's flags but the inspector's, and the compile cache directory", () => {
    expect(inheritedFlags(["--inspect-brk=9229", "--conditions=source", "--debug-port=1", "--cpu-prof"])).toEqual([
      "--conditions=source",
      "--cpu-prof",
    ])
    const environment = { PATH: "/bin" }
    expect(workerEnvironment(environment, undefined)).toBe(environment)
    expect(workerEnvironment(environment, "/c/compile/v26-arm64-x-501")).toEqual({
      PATH: "/bin",
      NODE_COMPILE_CACHE: "/c/compile",
    })
  })

  it("adapts a child process: messages only while connected, events, kill", () => {
    const sent: unknown[] = []
    const child = Object.assign(new EventEmitter(), {
      connected: true,
      killed: false,
      send: (message: unknown, callback: (error: Error | null) => void) => {
        sent.push(message)
        callback(null)
        return true
      },
      kill: () => {
        child.killed = true
        return true
      },
    })
    const worker = processWorker(child as unknown as ChildProcess)
    const seen: unknown[] = []
    worker.on("message", (message) => seen.push(message))
    worker.on("exit", () => seen.push("exit"))
    worker.send(END)
    child.connected = false
    worker.send(END)
    child.emit("message", { failed: true })
    child.emit("exit")
    worker.terminate()
    expect({ sent, seen, killed: child.killed }).toEqual({
      sent: [END],
      seen: [{ failed: true }, "exit"],
      killed: true,
    })
  })

  it("lints in a child process started with its setup, which exits after END", async () => {
    const worker = spawnWorker({ options: { cwd: base, ruleset: "rules.yaml" }, keys: undefined })
    const reply = new Promise((resolve) => worker.on("message", resolve))
    const exit = new Promise((resolve) => worker.on("exit", () => resolve("exit")))
    worker.send({ index: 0, input: "a.yaml" })
    expect(await reply).toMatchObject({ results: [{ code: "title" }], rules: [{ name: "title" }] })
    worker.send(END)
    expect(await exit).toBe("exit")
    worker.send(END)
  })
})
