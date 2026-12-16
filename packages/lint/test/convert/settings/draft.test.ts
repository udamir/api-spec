import { describe, expect, it } from "vite-plus/test"
import { Draft } from "../../../src/convert/settings/draft.ts"

describe("Draft", () => {
  it("adds entries with the file and tool, a later entry of an id replacing the earlier", () => {
    const draft = new Draft("a.yaml", "spectral")
    draft.report({ id: "x", outcome: "unconvertible", reason: "unknown-rule", note: "" })
    draft.report({ id: "y", outcome: "catalog", target: [] })
    draft.report({ id: "x", outcome: "catalog", target: ["n"], note: "close" })
    expect(draft.entries).toEqual([
      { file: "a.yaml", tool: "spectral", id: "y", outcome: "catalog" },
      { file: "a.yaml", tool: "spectral", id: "x", outcome: "catalog", target: ["n"], note: "close" },
    ])
    expect(draft.hasUnconverted).toBe(false)
    draft.report({ id: "z", outcome: "imported" })
    expect(draft.hasUnconverted).toBe(true)
  })

  it("keeps the enabled or stricter setting of an id", () => {
    const draft = new Draft("a.yaml", "redocly")
    draft.set("r", { severity: "warn" })
    draft.set("r", { severity: "off" })
    expect(draft.settings.get("r")).toEqual({ severity: "warn" })
    draft.set("r", { severity: "error" })
    draft.set("r", { severity: "error", options: { a: 1 } })
    expect(draft.settings.get("r")).toEqual({ severity: "error", options: { a: 1 } })
    draft.set("s", { severity: "custom" })
    draft.set("s", { severity: "on" })
    expect(draft.settings.get("s")).toEqual({ severity: "custom" })
    draft.set("t", { severity: "warn" })
    draft.set("t", { severity: "custom" })
    expect(draft.settings.get("t")).toEqual({ severity: "warn" })
    draft.set("s", { severity: "hint" })
    expect(draft.settings.get("s")).toEqual({ severity: "custom" })
    expect([...draft.explicit]).toEqual(["r", "s", "t"])
  })
})
