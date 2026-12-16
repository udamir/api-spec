import { describe, expect, it } from "vite-plus/test"
import { nativePattern } from "../../../src/convert/declarative/patterns.ts"

describe("nativePattern", () => {
  it("keeps a source that compiles with the u flag and a slashed text that compiles", () => {
    expect(nativePattern("^[a-z]+$")).toBe("^[a-z]+$")
    expect(nativePattern("/^x/i")).toBe("/^x/i")
  })

  it("writes a source that compiles only without the u flag in slashes", () => {
    expect(nativePattern("[a-z\\_]")).toBe("/[a-z\\_]/")
  })

  it("gives nothing for a text that does not compile", () => {
    expect(nativePattern("(")).toBeUndefined()
    expect(nativePattern("/(/")).toBeUndefined()
  })
})
