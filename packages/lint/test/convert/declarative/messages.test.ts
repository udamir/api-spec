import { describe, expect, it } from "vite-plus/test"
import { convertMessage } from "../../../src/convert/declarative/messages.ts"

describe("convertMessage", () => {
  it("keeps placeholders with a native one and drops the others", () => {
    expect(convertMessage("{{ property }} is {{value}}", { property: "{{property}}", value: "{{value}}" })).toEqual({
      message: "{{property}} is {{value}}",
      dropped: [],
    })
    expect(convertMessage("Bad {{path}}  here: {{error}}", { error: "{{error}}" })).toEqual({
      message: "Bad here: {{error}}",
      dropped: ["path"],
    })
    expect(convertMessage("{{constructor}}", {})).toEqual({ message: "", dropped: ["constructor"] })
  })
})
