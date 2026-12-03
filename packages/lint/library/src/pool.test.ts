import { EventEmitter } from "node:events"
import { describe, expect, it } from "vite-plus/test"
import { Pool, workerEntry, type PoolWorker, type Task, type WorkerSetup } from "./pool.ts"
import type { Run } from "./result-cache.ts"

const run = (code: string): Run => ({
  results: [
    {
      code,
      message: code,
      path: [],
      severity: 0,
      range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
      pointer: "",
    },
  ],
  rules: [{ name: code, description: undefined, documentationUrl: undefined, severity: 0, enabled: true }],
})

class FakeWorker extends EventEmitter {
  readonly posted: unknown[] = []
  terminated = false

  postMessage(value: unknown): void {
    this.posted.push(value)
  }

  terminate(): Promise<number> {
    this.terminated = true
    return Promise.resolve(1)
  }

  /** Replies to the last task with a run named after its input. */
  answer(): void {
    const task = this.posted.at(-1) as Task
    this.emit("message", { ...run(typeof task.input === "string" ? task.input : "?"), index: task.index })
  }
}

const setup: WorkerSetup = { options: {}, keys: undefined }

const tasks = (...inputs: string[]): Task[] => inputs.map((input, index) => ({ index, input }))

const start = (count: number, list: Task[]) => {
  const workers: FakeWorker[] = []
  const pool = new Pool(list, count, setup, () => {
    const worker = new FakeWorker()
    workers.push(worker)
    return worker as unknown as PoolWorker
  })
  return { pool, workers }
}

describe("Pool", () => {
  it("feeds each worker one task at a time and settles the runs by index", async () => {
    const { pool, workers } = start(2, tasks("a", "b", "c"))
    const [one, two] = workers as [FakeWorker, FakeWorker]
    expect(one.posted).toEqual([{ index: 0, input: "a" }])
    expect(two.posted).toEqual([{ index: 1, input: "b" }])
    two.answer()
    expect(two.posted.at(-1)).toEqual({ index: 2, input: "c" })
    two.answer()
    expect(two.posted.at(-1)).toBeNull()
    one.answer()
    expect(one.posted.at(-1)).toBeNull()
    expect(await Promise.all([0, 1, 2].map(async (index) => pool.result(index)))).toEqual([
      run("a"),
      run("b"),
      run("c"),
    ])
    expect(await pool.result(7)).toBeUndefined()
    one.emit("exit")
    two.emit("message", run("late"))
    pool.close()
    expect(two.terminated).toBe(true)
  })

  it("gives undefined for an invalid reply and for the task of a worker that fails", async () => {
    const { pool, workers } = start(2, tasks("a", "b", "c", "d"))
    const [one, two] = workers as [FakeWorker, FakeWorker]
    one.emit("message", { failed: true })
    expect(await pool.result(0)).toBeUndefined()
    two.emit("error", new Error("crash"))
    two.emit("exit")
    expect(await pool.result(1)).toBeUndefined()
    one.answer()
    expect(await pool.result(2)).toEqual(run("c"))
    one.emit("exit")
    expect(await pool.result(3)).toBeUndefined()
  })

  it("settles every task without a reply when closed", async () => {
    const { pool, workers } = start(1, tasks("a", "b"))
    pool.close()
    expect(workers[0]?.terminated).toBe(true)
    expect([await pool.result(0), await pool.result(1)]).toEqual([undefined, undefined])
  })

  it("starts the worker module next to it", () => {
    expect(workerEntry("file:///p/src/pool.ts")).toEqual({
      url: new URL("file:///p/src/worker.ts"),
      options: { execArgv: ["--conditions=source"] },
    })
    expect(workerEntry("file:///p/dist/index.mjs")).toEqual({ url: new URL("file:///p/dist/worker.mjs"), options: {} })
  })
})
