// `lintFiles`: the same results and rules as one thread, in input order, with real workers and with fake ones that
// fail; cache hits answered without workers; errors in input order.

import { EventEmitter } from "node:events"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { parseDocument } from "../../src/parse/index.ts"
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test"
import { BYTES_PER_WORKER, lintMany, workerCount, workerOptions } from "../../src/linter/files.ts"
import { createLinter, FileLinter } from "../../src/linter/lint.ts"
import { END, type Spawn, type Task, type ToWorker } from "../../src/linter/pool.ts"
import type { AnyInput, LintInput, LintOptions } from "../../src/linter/types.ts"

/** Every item of an async iterable, in order. */
const collectAll = async <T>(items: AsyncIterable<T>): Promise<T[]> => {
  const all: T[] = []
  for await (const item of items) all.push(item)
  return all
}

const doc = (title: string, extra = ""): string =>
  `openapi: 3.0.3\ninfo:\n  title: ${title}\n  version: "1"\n  description: ""\npaths: {}\n${extra}`

const RULES = `rules:
  no-empty-description:
    on: [Type, Api]
    severity: error
    then: { property: description, minLength: 1 }
`

const JS_RULES = `const { truthy } = require("@stoplight/spectral-functions")
module.exports = {
  rules: {
    "title-upper": {
      given: "$.info.title",
      severity: "warn",
      then: { function: (title) => (/^[A-Z]/.test(title) ? [] : [{ message: "Title must start upper case" }]) },
    },
    "has-paths": { given: "$", then: { field: "paths", function: truthy } },
  },
}
`

/** A rule that ends the process it runs in when that is a lint worker: every worker crashes on its first task. */
const CRASH_RULES = `module.exports = {
  rules: {
    "crash-in-worker": {
      given: "$.info",
      then: {
        function: () => {
          if (/worker\\.(ts|mjs)$/.test(process.argv[1] ?? "")) process.exit(3)
          return [{ message: "linted here" }]
        },
      },
    },
  },
}
`

let base = ""

const write = (files: Record<string, string>): void => {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(base, name)), { recursive: true })
    writeFileSync(join(base, name), text)
  }
}

const GAMMA = JSON.stringify({ openapi: "3.0.3", info: { title: "gamma", version: "1", description: "" }, paths: {} })

const NAMES = ["a.yaml", "b.yaml", "c.json", "d.yaml", "e.yaml", "f.yaml"]

beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "aspec-lint-files-")))
  write({
    "native/aspec-lint.yaml": RULES,
    "rules.js": JS_RULES,
    "crash.js": CRASH_RULES,
    "a.yaml": doc("alpha", "components:\n  schemas:\n    Pet:\n      $ref: ./pet.yaml\n"),
    "pet.yaml": 'type: object\ndescription: ""\n',
    "b.yaml": doc("Beta"),
    "c.json": GAMMA,
    "d.yaml": `${doc("Delta")}x-big: "${"x".repeat(5000)}"\n`,
    "e.yaml": "asyncapi: 2.6.0\ninfo:\n  title: e\n  version: '1'\n  description: ''\nchannels: {}\n",
    "f.yaml": "openapi: 3.0.3\ninfo: [\n",
    "proto/shop/v1/shop.proto": 'syntax = "proto3";\npackage shop.v1;\nmessage Item { string itemName = 1; }\n',
  })
})

afterAll(() => rmSync(base, { recursive: true, force: true }))

const collect = async (options: LintOptions, inputs: readonly LintInput[]) => {
  const linter = createLinter({ cwd: base, ...options })
  const results = await collectAll(linter.lintFiles(inputs))
  return { results, rules: linter.rules() }
}

/** Fake workers that lint in this thread (or fail), recording the tasks they receive. */
const fakeSpawn = (options: { fail?: boolean; hold?: (task: Task) => boolean } = {}) => {
  const received: Task[] = []
  const workers: EventEmitter[] = []
  const spawn: Spawn = (setup) => {
    const worker = Object.assign(new EventEmitter(), {
      terminated: false,
      send: (message: ToWorker) => {
        if (message === END || !("index" in message)) return
        const task = message
        received.push(task)
        if (options.hold?.(task) === true) return
        if (options.fail === true) {
          setImmediate(() => worker.emit("error", new Error("crash")))
          return
        }
        new FileLinter(setup.options, setup.keys).run(task.input).then(
          (run) => worker.emit("message", run),
          () => worker.emit("message", { failed: true }),
        )
      },
      terminate: () => {
        worker.terminated = true
        return Promise.resolve(1)
      },
    })
    workers.push(worker)
    return worker
  }
  return { spawn, received, workers }
}

const work = (count: number, mebibytes: number) => ({ count, bytes: mebibytes * BYTES_PER_WORKER })

describe("workerCount", () => {
  it("uses this thread for one worker, and in auto mode one worker per mebibyte, at most half the cores", () => {
    expect(workerCount(undefined, work(10, 9), 8)).toBe(1)
    expect(workerCount(4, work(10, 0), 8)).toBe(4)
    expect(workerCount(4, work(3, 9), 8)).toBe(3)
    expect(workerCount(0, work(3, 9), 8)).toBe(1)
    expect(workerCount(2.5, work(3, 9), 8)).toBe(2)
    expect(workerCount("auto", work(48, 1.9), 15)).toBe(1)
    expect(workerCount("auto", work(12, 2.7), 15)).toBe(2)
    expect(workerCount("auto", work(5, 4.9), 15)).toBe(4)
    expect(workerCount("auto", work(81, 48), 15)).toBe(7)
    expect(workerCount("auto", work(81, 48), 8)).toBe(4)
    expect(workerCount("auto", work(3, 48), 15)).toBe(3)
    expect(workerCount("auto", work(81, 48), 3)).toBe(1)
  })

  it("sends workers serializable options only", () => {
    const keys = { environment: "e", ruleset: "r", options: "o" }
    const signal = new AbortController().signal
    const options: LintOptions = { cwd: "/w", signal, workers: 2, cache: "/c", loader: { io: {} } }
    expect(workerOptions(options, keys)).toEqual({ cwd: "/w", cache: "/c" })
    expect(workerOptions(options, undefined)).toEqual({ cwd: "/w" })
    expect(workerOptions({}, keys)).toEqual({})
  })
})

describe("lintFiles with workers", () => {
  it("gives the results and rules of one thread, in input order", async () => {
    const inputs: LintInput[] = [...NAMES.slice(0, 5), { file: "b.yaml" }, { proto: ["proto"] }, { text: doc("text") }]
    const single = await collect({ ruleset: "native/aspec-lint.yaml" }, inputs)
    // the configuration's rules apply to JSON and YAML documents, none to the protobuf module
    expect(single.results.map((results) => results.length)).toEqual([2, 1, 1, 1, 1, 1, 0, 1])
    expect(await collect({ ruleset: "native/aspec-lint.yaml", workers: 3 }, inputs)).toStrictEqual(single)
    const defaults = await collect({}, NAMES.slice(0, 5))
    expect(await collect({ workers: 2 }, NAMES.slice(0, 5))).toStrictEqual(defaults)
  })

  it("loads JavaScript rulesets in every worker", async () => {
    const single = await collect({ ruleset: "rules.js" }, NAMES.slice(0, 4))
    expect(single.results.flat().map((result) => result.code)).toContain("title-upper")
    expect(await collect({ ruleset: "rules.js", workers: 2 }, NAMES.slice(0, 4))).toStrictEqual(single)
  })

  it("lints in this thread the inputs of worker processes that crash", async () => {
    const single = await collect({ ruleset: "crash.js" }, NAMES.slice(0, 4))
    expect(single.results.flat().map((result) => result.message)).toEqual(Array(4).fill("linted here"))
    expect(await collect({ ruleset: "crash.js", workers: 2 }, NAMES.slice(0, 4))).toStrictEqual(single)
  })

  it("rejects at the first failing input, in input order, with the error of a run in one thread", async () => {
    const inputs = ["a.yaml", "none.yaml", "b.yaml"]
    const each = createLinter({ cwd: base, ruleset: "native/aspec-lint.yaml", workers: 2 }).lintFiles(inputs)
    expect((await each.next()).value).toHaveLength(2)
    await expect(each.next()).rejects.toMatchObject({ code: "document-unreadable" })
  })

  it("answers cache hits without workers", async () => {
    const cache = join(base, ".cache")
    const options = { cwd: base, ruleset: "native/aspec-lint.yaml", cache, workers: 2 }
    const first = await collectAll(createLinter(options).lintFiles(NAMES))
    const fake = fakeSpawn()
    const linter = new FileLinter(options)
    expect(await collectAll(lintMany(linter, NAMES, fake.spawn))).toStrictEqual(first)
    expect(fake.received).toEqual([])
    const mixed = await collectAll(lintMany(new FileLinter(options), [{ text: doc("t") }, "a.yaml"], fake.spawn))
    expect(mixed.map((results) => results.length)).toEqual([1, 2])
    write({ "b.yaml": doc("Beta", "x-changed: true\n"), "c.json": doc("changed") })
    await collectAll(lintMany(new FileLinter(options), NAMES, fake.spawn))
    expect(fake.received.map((task) => task.input)).toEqual(["b.yaml", "c.json"])
    write({ "b.yaml": doc("Beta"), "c.json": GAMMA })
  })

  it("starts the largest documents first and lints in this thread what workers cannot take", async () => {
    const fake = fakeSpawn()
    const document = parseDocument(doc("parsed"), join(base, "parsed.yaml"))
    const inputs: AnyInput[] = ["a.yaml", "d.yaml", { document }, "none.yaml", { text: doc("t") }, { proto: ["proto"] }]
    const linter = new FileLinter({ cwd: base, ruleset: "native/aspec-lint.yaml", workers: 4 })
    const each = lintMany(linter, inputs, fake.spawn)
    expect((await each.next()).value).toHaveLength(2)
    expect(fake.received.map((task) => task.index)).toEqual([1, 0, 4, 3, 5])
    expect((await each.next()).value).toHaveLength(1)
    expect((await each.next()).value).toHaveLength(1)
    await expect(each.next()).rejects.toMatchObject({ code: "document-unreadable" })
    const object = await createLinter({ cwd: base, ruleset: "native/aspec-lint.yaml" }).ruleset()
    if (object === undefined) throw new Error("no ruleset")
    const objects = new FileLinter({ cwd: base, ruleset: object, workers: 4 })
    expect(await collectAll(lintMany(objects, NAMES.slice(0, 4), fake.spawn))).toHaveLength(4)
    expect(fake.received).toHaveLength(5)
  })

  it("lints in this thread the tasks of workers that fail, and stops workers when the caller stops", async () => {
    const failing = fakeSpawn({ fail: true })
    const options = { cwd: base, ruleset: "native/aspec-lint.yaml", workers: 2 }
    const expected = await collect(options, NAMES.slice(0, 4))
    const linter = new FileLinter(options)
    expect(await collectAll(lintMany(linter, NAMES.slice(0, 4), failing.spawn))).toStrictEqual(expected.results)
    expect(linter.rules()).toStrictEqual(expected.rules)
    const fake = fakeSpawn()
    for await (const results of lintMany(new FileLinter(options), NAMES.slice(0, 4), fake.spawn)) {
      expect(results).toHaveLength(2)
      break
    }
    expect(fake.workers.every((worker) => Reflect.get(worker, "terminated") === true)).toBe(true)
  })

  it("stops the workers when the ruleset cannot be loaded", async () => {
    const fake = fakeSpawn({ hold: () => true })
    const linter = new FileLinter({ cwd: base, ruleset: "missing.yaml", workers: 2 })
    await expect(collectAll(lintMany(linter, NAMES.slice(0, 4), fake.spawn))).rejects.toThrow()
    expect(fake.workers).toHaveLength(2)
    expect(fake.workers.every((worker) => Reflect.get(worker, "terminated") === true)).toBe(true)
  })

  it("stops on abort", async () => {
    const controller = new AbortController()
    const fake = fakeSpawn()
    const linter = new FileLinter({
      cwd: base,
      ruleset: "native/aspec-lint.yaml",
      workers: 2,
      signal: controller.signal,
    })
    const each = lintMany(linter, NAMES.slice(0, 4), fake.spawn)
    controller.abort()
    await expect(each.next()).rejects.toMatchObject({ code: "aborted" })
    const later = new AbortController()
    const held = fakeSpawn({ hold: (task) => task.index !== 0 })
    const options = { cwd: base, ruleset: "native/aspec-lint.yaml", workers: 2, signal: later.signal }
    const running = lintMany(new FileLinter(options), ["d.yaml", "a.yaml", "b.yaml"], held.spawn)
    expect((await running.next()).value).toHaveLength(1)
    later.abort()
    await expect(running.next()).rejects.toMatchObject({ code: "aborted" })
  })
})
