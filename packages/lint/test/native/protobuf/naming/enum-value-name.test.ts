import { describe, expect, it } from "vite-plus/test"
import { enumValueUpperSnake } from "../../../../src/native/protobuf/naming/enum-value-name.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { PETS } from "../support.ts"

describe("enum-value-upper-snake", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(enumValueUpperSnake)
  })

  it("reports values that are not UPPER_SNAKE_CASE, in editions too", async () => {
    const text =
      'edition = "2023";\n\npackage pets.v1;\n\nenum Size {\n  SIZE_UNSPECIFIED = 0;\n  size_small = 1;\n  SIZE__LARGE = 2;\n  SIZE_XL2 = 3;\n}\n'
    expect(await lintWith(enumValueUpperSnake, text, PETS)).toEqual([
      {
        code: "enum-value-upper-snake",
        message: 'Enum value "SIZE__LARGE" is not UPPER_SNAKE_CASE',
        path: "components.enums.pets.v1.Size.values.SIZE__LARGE",
        severity: 1,
      },
      {
        code: "enum-value-upper-snake",
        message: 'Enum value "size_small" is not UPPER_SNAKE_CASE',
        path: "components.enums.pets.v1.Size.values.size_small",
        severity: 1,
      },
    ])
  })
})
