import type { DocumentView, JsonPath } from "../../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { lines, lint, protoDoc } from "../proto/helpers.ts"
import {
  bufFileLowerSnakeCase,
  bufPackageDefined,
  bufPackageDirectoryMatch,
  bufPackageLowerSnakeCase,
  bufPackageVersionSuffix,
  bufSyntaxSpecified,
} from "../../../src/rules/buf/files.ts"

const doc = protoDoc({
  files: {
    "a/b/ok.proto": { syntax: "proto3", package: "a.b" },
    "x/fooBar.proto": { syntax: "proto3", package: "a.fooBar.v1" },
    "none.proto": { syntax: "proto2" },
    dotless: { package: "dotless" },
  },
})

describe("package rules", () => {
  it("PACKAGE_DEFINED points at the file", () => {
    expect(lines(lint(bufPackageDefined, doc))).toEqual(["files/none.proto → Files must have a package defined."])
  })

  it("PACKAGE_DIRECTORY_MATCH", () => {
    expect(lines(lint(bufPackageDirectoryMatch, doc))).toEqual([
      'files/x/fooBar.proto/package → Files with package "a.fooBar.v1" must be within a directory "a/fooBar/v1" relative to root but were in directory "x".',
      'files/dotless/package → Files with package "dotless" must be within a directory "dotless" relative to root but were in directory ".".',
    ])
  })

  it("PACKAGE_LOWER_SNAKE_CASE", () => {
    expect(lines(lint(bufPackageLowerSnakeCase, doc))).toEqual([
      'files/x/fooBar.proto/package → Package name "a.fooBar.v1" should be lower_snake.case, such as "a.foo_bar.v1".',
    ])
  })

  it("PACKAGE_VERSION_SUFFIX", () => {
    expect(lines(lint(bufPackageVersionSuffix, doc))).toEqual([
      'files/a/b/ok.proto/package → Package name "a.b" should be suffixed with a correctly formed version, such as "a.b.v1".',
      'files/dotless/package → Package name "dotless" should be suffixed with a correctly formed version, such as "dotless.v1".',
    ])
  })
})

describe("FILE_LOWER_SNAKE_CASE", () => {
  it("checks the base name without its extension", () => {
    expect(lines(lint(bufFileLowerSnakeCase, doc))).toEqual([
      'files/x/fooBar.proto → Filename "fooBar.proto" should be lower_snake_case.proto, such as "foo_bar.proto".',
    ])
    const noExtension = protoDoc({ files: { "dir/Foo": {} } })
    expect(lines(lint(bufFileLowerSnakeCase, noExtension))).toEqual([
      'files/dir/Foo → Filename "Foo" should be lower_snake_case, such as "foo".',
    ])
  })
})

/** A document view whose source map has entries for the given paths. */
const viewWith = (located: readonly string[]): DocumentView => ({
  source: null,
  data: doc,
  diagnostics: [],
  parserResult: { data: doc, diagnostics: [] },
  getRangeForJsonPath: (path: JsonPath, closest?: boolean) =>
    closest !== true && located.includes(path.join("/"))
      ? { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }
      : undefined,
  trapAccess: <T extends object>(obj: T): T => obj,
})

describe("SYNTAX_SPECIFIED", () => {
  const message =
    'Files must have a syntax explicitly specified. If no syntax is specified, the file defaults to "proto2".'

  it("reports files without a located syntax statement", () => {
    const document = viewWith([
      "files/a/b/ok.proto",
      "files/a/b/ok.proto/syntax",
      "files/x/fooBar.proto",
      "files/none.proto",
      "files/dotless",
    ])
    expect(lines(lint(bufSyntaxSpecified, doc, null, { document, path: [] }))).toEqual([
      `files/x/fooBar.proto → ${message}`,
      `files/none.proto → ${message}`,
      `files/dotless → ${message}`,
    ])
  })

  it("falls back to the syntax key without locations", () => {
    expect(lines(lint(bufSyntaxSpecified, doc))).toEqual([`files/dotless → ${message}`])
    expect(lines(lint(bufSyntaxSpecified, doc, null, { document: viewWith([]), path: [] }))).toEqual([
      `files/dotless → ${message}`,
    ])
  })
})
