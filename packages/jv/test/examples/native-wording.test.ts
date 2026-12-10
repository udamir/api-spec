import { describe, expect, it } from "vite-plus/test"
import { nativeDetail, nativeExampleMessage } from "../../src/examples/native-wording.ts"

describe("native example wording", () => {
  it("names a missing value by its key", () => {
    expect(nativeDetail('#{{print("property")}}must exist', ["examples", 0, "payload"])).toBe('"payload" is missing')
    expect(nativeDetail('#{{print("property")}}must exist', [])).toBe("the value is missing")
  })

  it("keeps one sentence on one line, quoted values as written", () => {
    expect(nativeDetail('"a" property must be one of: "x. Y". Did you mean "x. Y"?', [])).toBe(
      '"a" property must be one of: "x. Y"; did you mean "x. Y"?',
    )
    expect(nativeDetail("Value\n  is wrong.", [])).toBe("Value is wrong")
  })

  it("names the default apart from examples", () => {
    expect(nativeExampleMessage("Number must be >= 1", ["default"], ["default"])).toBe(
      "Default does not match the schema: Number must be >= 1",
    )
    expect(nativeExampleMessage("Number must be >= 1", ["example"], ["example"])).toBe(
      "Example does not match the schema: Number must be >= 1",
    )
  })
})
