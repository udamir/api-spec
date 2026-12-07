import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterAll, describe, expect, it } from "vite-plus/test"
import { expectSame, MODULE } from "../chunk-helpers.ts"
import { memoryProtoIO } from "../../../src/parse/proto/io.ts"
import { loadProtoModule } from "../../../src/parse/proto/module.ts"
import { findProtoModules } from "../../../src/parse/proto/modules.ts"
import {
  chunkCount,
  chunkWorkerEntry,
  fileSizes,
  MIN_CHUNK_BYTES,
  splitBySize,
  workerRunner,
} from "../../../src/parse/proto/parallel.ts"

const base = realpathSync(mkdtempSync(join(tmpdir(), "fast-lint-chunks-")))
for (const [file, text] of Object.entries(MODULE)) {
  const path = join(base, file)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

afterAll(() => rmSync(base, { recursive: true, force: true }))

const refuse = () => Promise.reject(new Error("no thread"))

describe("splitBySize", () => {
  it("cuts contiguous runs of about equal size, none empty", () => {
    expect(splitBySize(["a", "b", "c", "d", "e"], [1, 1, 1, 1, 4], 2)).toEqual([["a", "b", "c", "d"], ["e"]])
    expect(splitBySize(["a", "b", "c"], [9, 1, 1], 3)).toEqual([["a"], ["b"], ["c"]])
    expect(splitBySize(["a", "b", "c"], [1, 1, 9], 2)).toEqual([["a", "b"], ["c"]])
    expect(splitBySize(["a", "b"], [0, 0], 1)).toEqual([["a", "b"]])
  })
})

describe("chunkCount", () => {
  it("takes the workers, at most one chunk per file and per chunk size", () => {
    expect(chunkCount(8, 100, 3 * MIN_CHUNK_BYTES)).toBe(3)
    expect(chunkCount(2.5, 100, 9 * MIN_CHUNK_BYTES)).toBe(2)
    expect(chunkCount(8, 2, 9 * MIN_CHUNK_BYTES)).toBe(2)
    expect(chunkCount(8, 100, 100, 0)).toBe(8)
    expect(chunkCount(8, 100, 0)).toBe(1)
  })
})

describe("worker threads", () => {
  it("build the chunks of a module read from disk", async () => {
    const [module] = await findProtoModules(join(base, "m"))
    if (module === undefined) throw new Error("no module")
    const single = await loadProtoModule(module)
    expectSame(await loadProtoModule(module, { workers: 2, chunkBytes: 1 }), single)
    // a small module is built in one piece
    expect(Object.keys((await loadProtoModule(module, { workers: 2 })).sourceMap)).toEqual(
      Object.keys(single.sourceMap),
    )
    expect(await fileSizes([join(base, "m/b/v1/b.proto")])).toEqual([MODULE["/m/b/v1/b.proto"]?.length])
  })

  it("reject when a chunk fails, and the module is built in one piece", async () => {
    const input = { entry: ["x.proto"], own: [["x.proto", join(base, "nothing.proto")] as const], searched: [] }
    await expect(workerRunner({ ...input, imports: "user", allowBuf: true })).rejects.toThrow(/ENOENT/)
    const io = memoryProtoIO(MODULE)
    const [module] = await findProtoModules("/m", io)
    if (module === undefined) throw new Error("no module")
    expectSame(
      await loadProtoModule(module, { io, workers: 2, chunkBytes: 1, runChunk: refuse }),
      await loadProtoModule(module, { io }),
    )
    // custom IO without a runner: one piece
    expect((await loadProtoModule(module, { io, workers: 2, chunkBytes: 1 })).issues).toBeDefined()
  })

  it("start from the worker module next to the code", () => {
    expect(chunkWorkerEntry("file:///p/src/proto/parallel.ts")).toEqual({
      url: new URL("file:///p/src/proto/chunk-worker.ts"),
      execArgv: ["--conditions=source"],
    })
    expect(chunkWorkerEntry("file:///p/dist/index.mjs")).toEqual({
      url: new URL("file:///p/dist/proto-chunk-worker.mjs"),
      execArgv: [],
    })
  })
})
