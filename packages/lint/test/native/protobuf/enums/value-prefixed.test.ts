import { describe, expect, it } from "vite-plus/test"
import { enumValuePrefixed } from "../../../../src/native/protobuf/enums/value-prefixed.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { PETS } from "../support.ts"

describe("enum-value-prefixed", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(enumValuePrefixed)
  })

  it("reports values without the enum's prefix and underscore, at each value", async () => {
    const text =
      'syntax = "proto2";\n\npackage pets.v1;\n\nenum HTTPStatus {\n  HTTP_STATUS_UNSPECIFIED = 0;\n  HTTP_STATUSOK = 1;\n  STATUS_NOT_FOUND = 2;\n}\n'
    expect(await lintWith(enumValuePrefixed, text, PETS)).toEqual([
      {
        code: "enum-value-prefixed",
        message: 'Enum value "HTTP_STATUSOK" is not prefixed with "HTTP_STATUS_"',
        path: "components.enums.pets.v1.HTTPStatus.values.HTTP_STATUSOK",
        severity: 1,
      },
      {
        code: "enum-value-prefixed",
        message: 'Enum value "STATUS_NOT_FOUND" is not prefixed with "HTTP_STATUS_"',
        path: "components.enums.pets.v1.HTTPStatus.values.STATUS_NOT_FOUND",
        severity: 1,
      },
    ])
  })

  it("prefixes the values of a nested enum with the nested enum's own name, in editions too", async () => {
    const text =
      'edition = "2023";\n\npackage pets.v1;\n\nmessage Pet {\n  enum Size {\n    SIZE_UNSPECIFIED = 0;\n    SIZE_SMALL = 1;\n  }\n}\n'
    expect(await lintWith(enumValuePrefixed, text, PETS)).toEqual([])
  })
})
