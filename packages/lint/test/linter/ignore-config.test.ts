// The ignore files a `aspec-lint.yaml` names (`ignoreFiles`, written by `aspec lint migrate`): read instead of the ones
// found next to `redocly.yaml` or in the working directory; the `ignoreFiles` option replaces them in turn.

import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, describe, expect, it } from "vite-plus/test"
import { createLinter } from "../../src/linter/lint.ts"

const dir = realpathSync(mkdtempSync(join(tmpdir(), "fast-lint-ignore-config-")))

afterAll(() => rmSync(dir, { recursive: true, force: true }))

writeFileSync(join(dir, "aspec-lint.yaml"), "import: [redocly.yaml]\nignoreFiles: [named.yaml]\n")
writeFileSync(join(dir, "redocly.yaml"), "rules:\n  info-contact: error\n")
writeFileSync(join(dir, "api.yaml"), 'openapi: 3.0.3\ninfo:\n  title: t\n  version: "1"\npaths: {}\n')
writeFileSync(join(dir, "named.yaml"), "api.yaml:\n  info-contact:\n    - '#/info/contact'\n")
writeFileSync(join(dir, ".redocly.lint-ignore.yaml"), "{}\n")

const codes = async (options: { ignoreFiles?: readonly string[] } = {}): Promise<string[]> => {
  const linter = createLinter({ ruleset: join(dir, "aspec-lint.yaml"), cwd: dir, ...options })
  const results = await linter.lint(join(dir, "api.yaml"))
  return results.map((result) => result.code)
}

describe("ignore files named by aspec-lint.yaml", () => {
  it("are read instead of the one next to redocly.yaml", async () => {
    expect(await codes()).not.toContain("info-contact")
    const linter = createLinter({ ruleset: join(dir, "aspec-lint.yaml"), cwd: dir })
    expect((await linter.suppressions()).files).toEqual([join(dir, "named.yaml")])
  })

  it("give way to the ignoreFiles option", async () => {
    expect(await codes({ ignoreFiles: [".redocly.lint-ignore.yaml"] })).toContain("info-contact")
  })
})
