// A module built in chunks is the module built in one piece, on real modules: buf's lint testdata (every module of
// two files or more, cut into 2, 3 and 7 chunks built in this thread) and, with FAST_LINT_FULL=1, googleapis
// (FAST_LINT_GOOGLEAPIS, 7,466 files) in 8 worker threads. Skipped when the corpus is not there.

import { existsSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import { buildChunk } from "../../src/parse/proto/chunk.ts"
import { loadProtoModule } from "../../src/parse/proto/module.ts"
import { findProtoModules } from "../../src/parse/proto/modules.ts"
import { expectSame } from "./chunk-helpers.ts"

const TEST_CORPUS =
  process.env["FAST_LINT_TEST_CORPUS"] ?? "/Users/damiryusipov/devProjects/jsProjects/github/fast-linter-test-corpus"
const LINT = join(TEST_CORPUS, "buf/private/bufpkg/bufcheck/testdata/lint")
const GOOGLEAPIS =
  process.env["FAST_LINT_GOOGLEAPIS"] ??
  "/Users/damiryusipov/devProjects/jsProjects/github/fast-lint-bench/corpus/googleapis"
const FULL = process.env["FAST_LINT_FULL"] === "1"

describe.skipIf(!existsSync(LINT))("buf lint testdata in chunks", () => {
  it("gives the documents of one build", async () => {
    let compared = 0
    for (const name of readdirSync(LINT).sort()) {
      for (const module of await findProtoModules(join(LINT, name))) {
        if (module.files.length < 2) continue
        const single = await loadProtoModule(module)
        for (const workers of [2, 3, 7]) {
          let calls = 0
          const runChunk = (input: Parameters<typeof buildChunk>[0]) => {
            calls++
            return buildChunk(input)
          }
          expectSame(await loadProtoModule(module, { workers, chunkBytes: 1, runChunk }), single)
          expect(calls).toBe(Math.min(workers, module.files.length))
        }
        compared++
      }
    }
    expect(compared).toBeGreaterThan(30)
  })
})

describe.skipIf(!FULL || !existsSync(GOOGLEAPIS))("googleapis in worker threads", () => {
  it("gives the document of one build", async () => {
    const [module] = await findProtoModules(GOOGLEAPIS)
    if (module === undefined) throw new Error("no module")
    expectSame(await loadProtoModule(module, { workers: 8 }), await loadProtoModule(module))
  })
})
