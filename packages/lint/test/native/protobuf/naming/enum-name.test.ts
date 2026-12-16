import { describe, expect, it } from "vite-plus/test"
import { enumNamePascal } from "../../../../src/native/protobuf/naming/enum-name.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { PETS } from "../support.ts"

describe("enum-name-pascal", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(enumNamePascal)
  })

  it("reports top-level and nested enums that are not PascalCase", async () => {
    const text =
      'syntax = "proto2";\n\npackage pets.v1;\n\nenum PET_KIND {\n  PET_KIND_UNSPECIFIED = 0;\n}\n\nmessage Pet {\n  enum Color {\n    COLOR_UNSPECIFIED = 0;\n  }\n  enum size {\n    SIZE_UNSPECIFIED = 0;\n  }\n}\n'
    expect(await lintWith(enumNamePascal, text, PETS)).toEqual([
      {
        code: "enum-name-pascal",
        message: 'Enum "PET_KIND" is not PascalCase',
        path: "components.enums.pets.v1.PET_KIND",
        severity: 1,
      },
      {
        code: "enum-name-pascal",
        message: 'Enum "size" is not PascalCase',
        path: "components.enums.pets.v1.Pet.size",
        severity: 1,
      },
    ])
  })
})
