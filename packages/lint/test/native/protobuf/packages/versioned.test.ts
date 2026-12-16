import { describe, expect, it } from "vite-plus/test"
import { isVersioned, packageVersioned } from "../../../../src/native/protobuf/packages/versioned.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"

describe("package-versioned", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(packageVersioned)
  })

  it("reports a package whose last component is no version, at its package", async () => {
    expect(
      await lintWith(packageVersioned, 'syntax = "proto2";\n\npackage pets.v1.api;\n', { file: "a.proto" }),
    ).toEqual([
      {
        code: "package-versioned",
        message: 'Package "pets.v1.api" has no version suffix such as "v1"',
        path: "files.a.proto.package",
        severity: 1,
      },
    ])
  })

  it("ignores a file without a package", async () => {
    expect(await lintWith(packageVersioned, 'edition = "2023";\n\nmessage Pet {}\n')).toEqual([])
  })

  it("knows the version forms", () => {
    for (const pkg of ["v1", "pets.v1", "pets.v2beta1", "pets.v1alpha", "pets.v1p2beta3", "pets.v3test", "pets.v10"])
      expect(isVersioned(pkg), pkg).toBe(true)
    for (const pkg of ["pets", "pets.v", "pets.version1", "pets.V1", "pets.v1.api", "pets.v1gamma", "pets.1"])
      expect(isVersioned(pkg), pkg).toBe(false)
  })
})
