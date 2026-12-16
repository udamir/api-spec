// Regressions found on real modules, each a buf workspace under fixtures/buf-regressions with buf 1.75.0's output
// (`buf lint --error-format json > buf.json`): `lint` on its buf.yaml runs buf through its runner beside the native
// rules, and buf's results keep buf's annotations, span and message.

import { execFileSync } from "node:child_process"
import { readdirSync, readFileSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import { lint } from "../../src/linter/index.ts"
import { installed } from "../vendors/support.ts"

const onPath = (): boolean => {
  try {
    execFileSync("buf", ["--version"], { stdio: "ignore" })
    return true
  } catch {
    return false
  }
}

const available = onPath() || installed("@bufbuild/buf/package.json")

const FIXTURES = join(import.meta.dirname, "fixtures/buf-regressions")

interface Annotation {
  readonly path: string
  readonly start_line: number
  readonly start_column: number
  readonly end_line: number
  readonly end_column: number
  readonly type: string
  readonly message: string
}

const expected = (dir: string): Annotation[] =>
  readFileSync(join(dir, "buf.json"), "utf8")
    .split("\n")
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line) as Annotation)

describe.skipIf(!available)("buf regressions", () => {
  for (const name of readdirSync(FIXTURES).sort()) {
    it(name, async () => {
      const dir = join(FIXTURES, name)
      const results = await lint(join(dir, "buf.yaml"))
      const actual = results
        .filter((result) => result.tool === "buf")
        .map((result): Annotation => ({
          path: relative(dir, result.source ?? ""),
          start_line: result.range.start.line + 1,
          start_column: result.range.start.character + 1,
          end_line: result.range.end.line + 1,
          end_column: result.range.end.character + 1,
          type: result.code,
          message: result.message,
        }))
      expect(actual).toEqual(expected(dir))
    })
  }
})
