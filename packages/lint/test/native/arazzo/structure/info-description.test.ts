import { describe, expect, it } from "vite-plus/test"
import { infoDescription } from "../../../../src/native/arazzo/structure/info-description.ts"
import { expectExamples } from "../../support/lint-with.ts"
import { doc, lines } from "../support.ts"

describe("info-description (arazzo)", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(infoDescription)
  })

  it("reports a missing, non-string or empty description, and nothing without an Info object", async () => {
    expect(await lines(infoDescription, doc({ info: { title: "T", version: "1", description: 3 } }))).toEqual([
      'info Info has no "description"',
    ])
    expect(await lines(infoDescription, doc({ info: { title: "T", version: "1", description: " " } }))).toEqual([
      'info.description Info has an empty "description"',
    ])
    expect(await lines(infoDescription, doc({ info: "T" }))).toEqual([])
  })
})
