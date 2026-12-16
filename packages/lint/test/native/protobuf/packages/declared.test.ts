import { describe, expect, it } from "vite-plus/test"
import { packageDeclared } from "../../../../src/native/protobuf/packages/declared.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { HEADER, PETS } from "../support.ts"

describe("package-declared", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(packageDeclared)
  })

  it("reports a file without a package at the file, in proto2, proto3 and editions", async () => {
    for (const syntax of ['syntax = "proto2";', 'syntax = "proto3";', 'edition = "2023";'])
      expect(await lintWith(packageDeclared, `${syntax}\n\nmessage Pet {}\n`, PETS)).toEqual([
        {
          code: "package-declared",
          message: 'File "pets/v1/pets.proto" declares no package',
          path: "files.pets/v1/pets.proto",
          severity: 1,
        },
      ])
  })

  it("accepts a file with a package", async () => {
    expect(await lintWith(packageDeclared, `${HEADER}message Pet {}\n`, PETS)).toEqual([])
  })
})
