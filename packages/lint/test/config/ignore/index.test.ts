// The ignore-file entry of `src/config` and its lazy loading: reading a file from disk, and a generation that refuses to
// drop what it cannot read.

import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, describe, expect, it } from "vite-plus/test"
import { generateIgnoreFile, parseIgnoreFile } from "../../../src/config/ignore/index.ts"
import { IGNORE_FILE, ignoreFileText, loadIgnoreFile } from "../../../src/config/ignore/lazy.ts"

const base = realpathSync(mkdtempSync(join(tmpdir(), "aspec-lint-ignore-file-")))
afterAll(() => rmSync(base, { recursive: true, force: true }))

describe("the ignore file", () => {
  it("is named .aspec-lint-ignore.yaml", () => {
    expect(IGNORE_FILE).toBe(".aspec-lint-ignore.yaml")
  })

  it("is read from disk; a missing file is undefined, an unreadable one a note", async () => {
    const file = join(base, IGNORE_FILE)
    writeFileSync(file, "api.yaml:\n  r: ['#/info']\n")
    expect((await loadIgnoreFile(file))?.entries.map((entry) => entry.source)).toEqual([join(base, "api.yaml")])
    expect(await loadIgnoreFile(join(base, "missing.yaml"))).toBeUndefined()
    expect(await loadIgnoreFile(base)).toEqual({
      file: base,
      entries: [],
      notes: [expect.stringMatching(/^not read: /)],
    })
    const io = { readFile: () => Promise.resolve("a.yaml:\n  r: ['#']\n") }
    expect((await loadIgnoreFile("/x/i.yaml", { io }))?.entries).toHaveLength(1)
    expect(parseIgnoreFile("/x/i.yaml", "a.yaml:\n  r: ['#']\n").entries).toHaveLength(1)
  })

  it("is generated over its previous text, and not over a text it cannot read whole", async () => {
    const linted = [{ document: "/x/a.yaml", problems: [{ code: "r", source: "/x/a.yaml", path: ["info"] }] }]
    expect(await ignoreFileText("/x/i.yaml", undefined, linted)).toEqual({
      text: 'a.yaml:\n  r:\n    - "#/info"\n',
      problems: 1,
    })
    expect(generateIgnoreFile("/x/i.yaml", "b.yaml:\n  s: ['#']\n", linted).text).toBe(
      'a.yaml:\n  r:\n    - "#/info"\nb.yaml:\n  s:\n    - "#"\n',
    )
    expect(() => generateIgnoreFile("/x/i.yaml", "b.yaml: [s]\n", linted)).toThrow(
      expect.objectContaining({
        code: "unsupported-input",
        message: expect.stringContaining("/x/i.yaml is not regenerated"),
      }),
    )
  })
})
