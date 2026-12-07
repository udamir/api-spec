import { describe, expect, it } from "vite-plus/test"
import { lines, lint, protoDoc } from "../proto/helpers.ts"
import {
  bufDirectorySamePackage,
  bufPackageNoImportCycle,
  bufPackageSameDirectory,
  bufPackageSameGoPackage,
  bufPackageSameJavaMultipleFiles,
} from "../../../src/rules/buf/packages.ts"

describe("DIRECTORY_SAME_PACKAGE", () => {
  it("names the packages of a directory, with or without files without a package", () => {
    const doc = protoDoc({
      files: {
        "a.proto": { package: "a" },
        "b.proto": { package: "b" },
        "one/c.proto": { package: "c" },
        "one/none.proto": {},
        "two/c.proto": { package: "c" },
        "two/d.proto": { package: "d" },
        "two/none.proto": {},
        "three/e.proto": { package: "e" },
      },
    })
    expect(lines(lint(bufDirectorySamePackage, doc))).toEqual([
      'files/a.proto/package → Multiple packages "a,b" detected within directory ".".',
      'files/b.proto/package → Multiple packages "a,b" detected within directory ".".',
      'files/one/c.proto/package → Package "c" and file with no package detected within directory "one".',
      'files/one/none.proto → Package "c" and file with no package detected within directory "one".',
      'files/two/c.proto/package → Multiple packages "c,d" and file with no package detected within directory "two".',
      'files/two/d.proto/package → Multiple packages "c,d" and file with no package detected within directory "two".',
      'files/two/none.proto → Multiple packages "c,d" and file with no package detected within directory "two".',
    ])
  })
})

describe("PACKAGE_SAME_DIRECTORY", () => {
  it("reports every file of a package spread over directories", () => {
    const doc = protoDoc({
      files: { "b/x.proto": { package: "p" }, "a/y.proto": { package: "p" }, "a/z.proto": { package: "q" } },
    })
    expect(lines(lint(bufPackageSameDirectory, doc))).toEqual([
      'files/b/x.proto/package → Multiple directories "a,b" contain files with package "p".',
      'files/a/y.proto/package → Multiple directories "a,b" contain files with package "p".',
    ])
  })
})

describe("PACKAGE_SAME_<option>", () => {
  it("reports differing values, at the option or at the file without it", () => {
    const doc = protoDoc({
      files: {
        "a.proto": { package: "p", options: { go_package: "x" } },
        "b.proto": { package: "p", options: { go_package: "y" } },
        "c.proto": { package: "q", options: { go_package: "x" } },
        "d.proto": { package: "q" },
        "e.proto": { package: "r", options: { go_package: "x" } },
      },
    })
    expect(lines(lint(bufPackageSameGoPackage, doc))).toEqual([
      'files/a.proto/options/go_package → Files in package "p" have multiple values "x,y" for option "go_package" and all values must be equal.',
      'files/b.proto/options/go_package → Files in package "p" have multiple values "x,y" for option "go_package" and all values must be equal.',
      'files/c.proto/options/go_package → Files in package "q" have both values "x" and no value for option "go_package" and all values must be equal.',
      'files/d.proto → Files in package "q" have both values "x" and no value for option "go_package" and all values must be equal.',
    ])
  })

  it("compares boolean options as text", () => {
    const doc = protoDoc({
      files: { "a.proto": { package: "p", options: { java_multiple_files: true } }, "b.proto": { package: "p" } },
    })
    expect(lines(lint(bufPackageSameJavaMultipleFiles, doc))).toEqual([
      'files/a.proto/options/java_multiple_files → Files in package "p" have both values "true" and no value for option "java_multiple_files" and all values must be equal.',
      'files/b.proto → Files in package "p" have both values "true" and no value for option "java_multiple_files" and all values must be equal.',
    ])
  })
})

describe("PACKAGE_NO_IMPORT_CYCLE", () => {
  it("reports imports of linted files that start a package cycle", () => {
    const doc = protoDoc({
      files: {
        "a1.proto": { package: "a", imports: ["d1.proto"] },
        "b1.proto": { package: "b", imports: ["c1.proto"] },
        "b2.proto": { package: "b" },
        "c1.proto": { package: "c", imports: ["d1.proto", "c2.proto", "none.proto", "missing.proto"] },
        "c2.proto": { package: "c" },
        "d1.proto": { package: "d", imports: ["b2.proto"] },
        "none.proto": { imports: ["a1.proto"] },
      },
    })
    const files = ["a1.proto", "c1.proto", "c2.proto", "d1.proto", "none.proto"]
    expect(lines(lint(bufPackageNoImportCycle, doc, { files }))).toEqual([
      "files/c1.proto/imports/0 → Package import cycle: c -> d -> b -> c",
      "files/d1.proto/imports/0 → Package import cycle: d -> b -> c -> d",
    ])
  })
})
