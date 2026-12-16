import { describe, expect, it } from "vite-plus/test"
import { sourceDescriptionNameUnique } from "../../../../src/native/arazzo/sources/source-description-name-unique.ts"
import { sourceDescriptionNameValid } from "../../../../src/native/arazzo/sources/source-description-name-valid.ts"
import { expectExamples } from "../../support/lint-with.ts"
import { doc, large, lines } from "../support.ts"

const sourceDescriptions = [
  { name: "api", url: "a.yaml" },
  { url: "b.yaml" },
  { name: "api", url: "c.yaml" },
  { name: "a b", url: "d.yaml" },
  { name: "", url: "e.yaml" },
]

describe("source-description-name-unique", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(sourceDescriptionNameUnique)
  })

  it("reports later duplicates", async () => {
    expect(await lines(sourceDescriptionNameUnique, doc({ sourceDescriptions }))).toEqual([
      'sourceDescriptions.2.name Source description name "api" is not unique',
    ])
    expect(await lines(sourceDescriptionNameUnique, large())).toEqual([])
  })
})

describe("source-description-name-valid", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(sourceDescriptionNameValid)
  })

  it("reports names outside the pattern, the empty one included", async () => {
    expect(await lines(sourceDescriptionNameValid, doc({ sourceDescriptions }))).toEqual([
      'sourceDescriptions.3.name Source description name "a b" has characters other than letters, digits, "-" and "_"',
      'sourceDescriptions.4.name Source description name "" has characters other than letters, digits, "-" and "_"',
    ])
    expect(await lines(sourceDescriptionNameValid, large())).toEqual([])
  })
})
