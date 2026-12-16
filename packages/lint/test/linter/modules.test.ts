import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { afterAll, describe, expect, it } from "vite-plus/test"
import { moduleFile, recordModules } from "../../src/linter/modules.ts"

const base = realpathSync(mkdtempSync(join(tmpdir(), "aspec-lint-modules-")))

afterAll(() => rmSync(base, { recursive: true, force: true }))

describe("recordModules", () => {
  it("records the files of the modules loaded while the task runs, imports included", async () => {
    writeFileSync(join(base, "helper.cjs"), "module.exports = 1\n")
    writeFileSync(join(base, "main.cjs"), "require('node:path'); module.exports = require('./helper.cjs') + 1\n")
    const require = createRequire(join(base, "main.cjs"))
    const recorded = await recordModules(() => Promise.resolve(require("./main.cjs") as unknown))
    expect(recorded.value).toBe(2)
    expect(recorded.modules).toEqual(expect.arrayContaining([join(base, "main.cjs"), join(base, "helper.cjs")]))
    writeFileSync(join(base, "later.cjs"), "module.exports = 3\n")
    const later = await recordModules(() => Promise.resolve(require("./later.cjs") as unknown))
    expect(later.modules).toEqual([join(base, "later.cjs")])
  })

  it("stops recording when the task fails", async () => {
    await expect(recordModules(() => Promise.reject(new Error("x")))).rejects.toThrow("x")
  })

  it("maps module URLs to files", () => {
    expect(moduleFile(`${pathToFileURL(join(base, "a.ts")).href}?v=1#h`)).toBe(join(base, "a.ts"))
    expect(moduleFile("node:fs")).toBeUndefined()
  })
})
