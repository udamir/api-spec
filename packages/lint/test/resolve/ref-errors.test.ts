import { describe, expect, it } from "vite-plus/test"
import { causeMessage, referenceMessage } from "../../src/resolve/ref-errors.ts"

const detail = (type: "missing" | "error" | "not-allowed", tokens: string[] = [], cause?: unknown) => ({
  type,
  ref: "other.json",
  document: "/api/other.json",
  tokens,
  ...(cause === undefined ? {} : { cause }),
})

describe("reference messages", () => {
  it("gives the text of a thrown value", () => {
    expect(causeMessage(new Error("boom"))).toBe("boom")
    expect(causeMessage("denied")).toBe("denied")
    expect(causeMessage(42)).toBe("42")
  })

  it("names a missing document or a missing place in it", () => {
    expect(referenceMessage("other.json", detail("missing"))).toBe(
      'Reference "other.json" cannot be resolved: "/api/other.json" does not exist',
    )
    expect(referenceMessage("other.json#/a~1b", detail("missing", ["a/b"]))).toBe(
      'Reference "other.json#/a~1b" cannot be resolved: "/api/other.json" has nothing at "/a~1b"',
    )
  })

  it("gives the cause of a read or access failure, or names the document", () => {
    expect(referenceMessage("other.json", detail("error"))).toBe(
      'Reference "other.json" cannot be resolved: "/api/other.json" cannot be read',
    )
    expect(referenceMessage("other.json", detail("not-allowed", [], "outside the root"))).toBe(
      'Reference "other.json" cannot be resolved: outside the root',
    )
  })
})
