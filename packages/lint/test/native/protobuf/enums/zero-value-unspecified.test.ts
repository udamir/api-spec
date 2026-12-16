import { describe, expect, it } from "vite-plus/test"
import { enumZeroValueUnspecified } from "../../../../src/native/protobuf/enums/zero-value-unspecified.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { PETS } from "../support.ts"

const PROTO2 = 'syntax = "proto2";\n\npackage pets.v1;\n\n'

describe("enum-zero-value-unspecified", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(enumZeroValueUnspecified)
  })

  it("reports a first value with another name, at the first value", async () => {
    expect(await lintWith(enumZeroValueUnspecified, `${PROTO2}enum Size {\n  SIZE_UNKNOWN = 0;\n}\n`, PETS)).toEqual([
      {
        code: "enum-zero-value-unspecified",
        message: 'First value of enum "Size" is not "SIZE_UNSPECIFIED" with number 0',
        path: "components.enums.pets.v1.Size.values.SIZE_UNKNOWN",
        severity: 1,
      },
    ])
  })

  it("reports a proto2 first value with the right name but another number", async () => {
    expect(
      (await lintWith(enumZeroValueUnspecified, `${PROTO2}enum Size {\n  SIZE_UNSPECIFIED = 1;\n}\n`, PETS)).map(
        (result) => result.path,
      ),
    ).toEqual(["components.enums.pets.v1.Size.values.SIZE_UNSPECIFIED"])
  })

  it("takes the suffix from the option", async () => {
    const text = `${PROTO2}enum Size {\n  SIZE_UNSPECIFIED = 0;\n}\n`
    expect(
      (await lintWith(enumZeroValueUnspecified, text, { ...PETS, options: { suffix: "INVALID" } })).map(
        (result) => result.message,
      ),
    ).toEqual(['First value of enum "Size" is not "SIZE_INVALID" with number 0'])
  })

  it("ignores an enum without values", async () => {
    const results = await lintWith(enumZeroValueUnspecified, `${PROTO2}enum Size {}\n`, PETS)
    expect(results.filter((result) => result.code === "enum-zero-value-unspecified")).toEqual([])
  })

  it("accepts the UNSPECIFIED value first, in editions too", async () => {
    const text = 'edition = "2023";\n\npackage pets.v1;\n\nenum Size {\n  SIZE_UNSPECIFIED = 0;\n  SIZE_SMALL = 1;\n}\n'
    expect(await lintWith(enumZeroValueUnspecified, text, PETS)).toEqual([])
  })
})
