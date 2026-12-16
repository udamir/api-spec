// What Spectral's bundler reads with: every file recorded, files that are not YAML or JSON passed through, remote
// rulesets refused.

import { describe, expect, it } from "vite-plus/test"
import { defaultToolIO } from "../../../src/vendors/io.ts"
import { bundlerIO, type Reads } from "../../../src/vendors/spectral/load.ts"

describe("bundlerIO", () => {
  it("records a module it reads as it is, and refuses remote rulesets", async () => {
    const reads: Reads = { files: new Set() }
    const io = bundlerIO({ ...defaultToolIO, readFile: () => Promise.resolve("export default {}") }, reads)
    expect(await io.fs.promises.readFile("/p/rules.mjs")).toBe("export default {}")
    expect([...reads.files]).toEqual(["/p/rules.mjs"])
    await expect(io.fetch("https://e.org/r.yaml")).rejects.toThrow("remote rulesets are not read: https://e.org/r.yaml")
  })
})
