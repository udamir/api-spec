import { describe, expect, it } from "vite-plus/test"
import { directoryOf, packageMatchesDirectory } from "../../../../src/native/protobuf/packages/matches-directory.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { HEADER, PETS } from "../support.ts"

describe("package-matches-directory", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(packageMatchesDirectory)
  })

  it("accepts a file in its package's directory", async () => {
    expect(await lintWith(packageMatchesDirectory, `${HEADER}message Pet {}\n`, PETS)).toEqual([])
  })

  it("reports a file in another directory, at its package", async () => {
    expect(
      await lintWith(packageMatchesDirectory, 'syntax = "proto2";\n\npackage pets.v2;\n', {
        file: "pets/v1/pets.proto",
      }),
    ).toEqual([
      {
        code: "package-matches-directory",
        message: 'Package "pets.v2" does not match directory "pets/v1"',
        path: "files.pets/v1/pets.proto.package",
        severity: 1,
      },
    ])
  })

  it("ignores a file without a package", async () => {
    expect(await lintWith(packageMatchesDirectory, 'edition = "2023";\n\nmessage Pet {}\n', PETS)).toEqual([])
  })

  it("names the directory of an import path", () => {
    expect(directoryOf("a.proto")).toBe(".")
    expect(directoryOf("a/b/c.proto")).toBe("a/b")
  })
})
