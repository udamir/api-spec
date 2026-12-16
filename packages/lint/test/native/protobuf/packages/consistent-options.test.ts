import { describe, expect, it } from "vite-plus/test"
import { packageConsistentOptions } from "../../../../src/native/protobuf/packages/consistent-options.ts"
import { expectExamples } from "../../support/lint-with.ts"
import { HEADER, lintModule } from "../support.ts"

const java = (value: string): string => `option java_package = "${value}";\n`

const file = (name: string, options: string): string => `${HEADER}${options}\nmessage ${name} {}\n`

describe("package-consistent-options", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(packageConsistentOptions)
  })

  it("accepts files of a package with the same options, and options of other packages", async () => {
    const options = 'option go_package = "example.com/pets/v1";\noption java_multiple_files = true;\n'
    expect(
      await lintModule(packageConsistentOptions, {
        "pets/v1/a.proto": `${HEADER}${options}message A {}\n`,
        "pets/v1/b.proto": `${HEADER}${options}message B {}\n`,
        "toys/v1/c.proto": 'syntax = "proto3";\n\npackage toys.v1;\n\noption go_package = "example.com/toys/v1";\n',
        "d.proto": 'syntax = "proto3";\n\nmessage D {}\n',
      }),
    ).toEqual([])
  })

  it("reports the files that differ from the value most files have, at the option or at the file", async () => {
    expect(
      await lintModule(packageConsistentOptions, {
        "pets/v1/a.proto": file("A", java("com.a")),
        "pets/v1/b.proto": file("B", java("com.b")),
        "pets/v1/c.proto": file("C", java("com.b")),
        "pets/v1/d.proto": file("D", ""),
      }),
    ).toEqual([
      {
        code: "package-consistent-options",
        message: 'Option "java_package" differs between files of package "pets.v1"',
        path: "files.pets/v1/a.proto.options.java_package",
        severity: 1,
      },
      {
        code: "package-consistent-options",
        message: 'Option "java_package" differs between files of package "pets.v1"',
        path: "files.pets/v1/d.proto",
        severity: 1,
      },
    ])
  })

  it("takes the first file's value in import path order on a tie", async () => {
    expect(
      await lintModule(packageConsistentOptions, {
        "pets/v1/b.proto": file("B", 'option go_package = "b";\n'),
        "pets/v1/a.proto": file("A", 'option go_package = "a";\n'),
      }),
    ).toEqual([
      {
        code: "package-consistent-options",
        message: 'Option "go_package" differs between files of package "pets.v1"',
        path: "files.pets/v1/b.proto.options.go_package",
        severity: 1,
      },
    ])
  })

  it("does not compare options outside the namespace options", async () => {
    expect(
      await lintModule(packageConsistentOptions, {
        "pets/v1/a.proto": file("A", 'option java_outer_classname = "A";\n'),
        "pets/v1/b.proto": file("B", 'option java_outer_classname = "B";\noption optimize_for = SPEED;\n'),
      }),
    ).toEqual([])
  })
})
