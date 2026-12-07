// The resolver's path functions against node:path (POSIX).

import { posix } from "node:path"
import fc from "fast-check"
import { describe, expect, it, vi } from "vite-plus/test"
import { childOf, parentOf, resolvePath, workingDirectory } from "../../src/resolve/paths.ts"

const segment = fc.constantFrom("a", "b", "..", ".", "", "c d", "x.yaml", "\\", "~")
const pathArb = fc
  .array(segment, { maxLength: 6 })
  .chain((parts) => fc.boolean().map((absolute) => (absolute ? "/" : "") + parts.join("/")))

describe("paths", () => {
  it("resolves like path.posix.resolve", () => {
    fc.assert(
      fc.property(pathArb, (path) => {
        expect(resolvePath(path)).toBe(posix.resolve(path))
        expect(parentOf(resolvePath(path))).toBe(posix.dirname(posix.resolve(path)))
        expect(childOf(resolvePath(path), "<entry>")).toBe(posix.join(posix.resolve(path), "<entry>"))
      }),
      { numRuns: 2000 },
    )
  })

  it("uses / as the working directory without a process", () => {
    expect(workingDirectory()).toBe(process.cwd())
    vi.stubGlobal("process", undefined)
    try {
      expect(workingDirectory()).toBe("/")
      expect(resolvePath("a/../b")).toBe("/b")
    } finally {
      vi.unstubAllGlobals()
    }
    vi.stubGlobal("process", { cwd: 1 })
    try {
      expect(workingDirectory()).toBe("/")
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
