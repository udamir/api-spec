// The proto adapter on real modules: the H5 fixtures of speclint-poc (locations of elements and build issues) and
// buf's lint testdata on comment ignores (FAST_LINT_TEST_CORPUS/buf, Apache-2.0, read in place): every annotation
// buf suppresses with a comment must be covered by a directive, and no other.

import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import type { JsonPath, SuppressionDirective } from "../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import type { ProtoDocument } from "../../src/parse/proto/document.ts"
import { loadProtoModule } from "../../src/parse/proto/module.ts"
import { findProtoModules } from "../../src/parse/proto/modules.ts"

const POC = process.env["FAST_LINT_POC"] ?? "/Users/damiryusipov/devProjects/jsProjects/github/speclint-poc/fixtures"
const TEST_CORPUS =
  process.env["FAST_LINT_TEST_CORPUS"] ?? "/Users/damiryusipov/devProjects/jsProjects/github/fast-linter-test-corpus"
const BUF = join(TEST_CORPUS, "buf/private/bufpkg/bufcheck")

const load = async (dir: string): Promise<ProtoDocument> => {
  const [module] = await findProtoModules(dir)
  if (module === undefined) throw new Error(`no module in ${dir}`)
  return loadProtoModule(module)
}

/** 1-based `file:line:column` of a path, the way H5 reported it. */
const at = (doc: ProtoDocument, path: JsonPath): string => {
  const location = doc.locate(path, true)
  if (location === undefined) return "-"
  return `${(location.source ?? "").split("/fixtures/")[1]}:${location.range.start.line + 1}:${location.range.start.character + 1}`
}

const shop = (kind: string, name: string, ...rest: string[]): string[] => [
  "components",
  kind,
  `shop.v1.${name}`,
  ...rest,
]

describe.skipIf(!existsSync(POC))("H5 proto fixtures", () => {
  it("locates each element in the file that defines it", async () => {
    const doc = await load(join(POC, "proto"))
    expect(doc.ownFiles.map((file) => file.split("/fixtures/")[1])).toEqual([
      "proto/orders/orders.proto",
      "proto/shop/v1/common.proto",
      "proto/shop/v1/pets.proto",
    ])
    expect(doc.diagnostics).toEqual([])
    expect({
      zero: at(doc, shop("enums", "Currency", "values", "USD")),
      legacy: at(doc, shop("messages", "legacy_note")),
      service: at(doc, ["services", "shop.v1.PetStore"]),
      rpc: at(doc, ["services", "shop.v1.PetStore", "methods", "list_pets"]),
      request: at(doc, ["services", "shop.v1.PetStore", "methods", "SearchPets", "request", "schema", "$ref"]),
      field: at(doc, shop("messages", "ListPetsRequest", "properties", "pageSize")),
      value: at(doc, shop("enums", "PetStatus", "values", "sold")),
      enum: at(doc, shop("enums", "pet_kind")),
      orders: at(doc, ["services", "OrderService"]),
    }).toEqual({
      zero: "proto/shop/v1/common.proto:15:3",
      legacy: "proto/shop/v1/common.proto:20:1",
      service: "proto/shop/v1/pets.proto:8:1",
      rpc: "proto/shop/v1/pets.proto:12:3",
      request: "proto/shop/v1/pets.proto:14:18",
      field: "proto/shop/v1/pets.proto:32:3",
      value: "proto/shop/v1/pets.proto:73:3",
      enum: "proto/shop/v1/pets.proto:77:1",
      orders: "proto/orders/orders.proto:7:1",
    })
  })

  it("reports build issues at their file and line", async () => {
    const doc = await load(join(POC, "proto-invalid"))
    const found = doc.diagnostics.map(
      (d) =>
        `${d.code} ${(d.source ?? "").split("/fixtures/")[1]}:${d.range.start.line + 1}:${d.range.start.character + 1}`,
    )
    expect(found.sort()).toEqual([
      "parser proto-invalid/broken.proto:6:17",
      "protoapi-build proto-invalid/bad.proto:10:18",
      "protoapi-build proto-invalid/bad.proto:5:1",
      "protoapi-build proto-invalid/bad.proto:8:3",
    ])
  })
})

interface Annotation {
  readonly file: string
  readonly line: number
  readonly rule: string
}

/** The annotations a test function of buf's `lint_test.go` expects. */
const expectedAnnotations = (test: string): Annotation[] => {
  const source = readFileSync(join(BUF, "lint_test.go"), "utf8")
  const start = source.indexOf(`func ${test}(`)
  const body = source.slice(start, source.indexOf("\nfunc ", start + 1))
  return [...body.matchAll(/NewFileAnnotation\(t, "([^"]+)", (\d+), \d+, \d+, \d+, "([A-Z_]+)"\)/g)].map((match) => ({
    file: match[1] ?? "",
    line: Number(match[2]),
    rule: match[3] ?? "",
  }))
}

const isPrefix = (prefix: JsonPath, path: readonly string[]): boolean =>
  prefix.every((segment, i) => String(segment) === path[i])

/** True when a directive for the rule covers an element that starts on the annotation's line. */
const covered = (doc: ProtoDocument, annotation: Annotation): boolean => {
  const starts = Object.entries(doc.sourceMap)
    .filter(([, location]) => location.file === annotation.file && location.start.line === annotation.line - 1)
    .map(([pointer]) =>
      pointer
        .slice(2)
        .split("/")
        .map((token) => token.replace(/~1/g, "/").replace(/~0/g, "~")),
    )
  return doc.directives.some(
    (directive: SuppressionDirective) =>
      directive.rules.includes(annotation.rule) && starts.some((path) => isPrefix(directive.path, path)),
  )
}

const MODULES: readonly [module: string, allowed: string, reported: string][] = [
  ["comment_ignores_on", "TestCommentIgnoresOff", ""],
  ["comment_ignores_cascade_on", "TestCommentIgnoresCascadeOff", ""],
  ["comment_ignores_off", "", "TestCommentIgnoresOff"],
  ["comment_ignores_cascade_off", "", "TestCommentIgnoresCascadeOff"],
  ["comment_ignores_multiple_fails", "", "TestCommentIgnoresOnlyRule"],
  ["comment_ignores_group", "", "TestCommentIgnoresGroup"],
]

describe.skipIf(!existsSync(BUF))("buf lint testdata on comment ignores", () => {
  it.each(MODULES)(
    "%s: suppressed annotations are covered, reported ones are not",
    async (module, suppressedBy, reportedBy) => {
      const doc = await load(join(BUF, "testdata/lint", module))
      const suppressed = suppressedBy === "" ? [] : expectedAnnotations(suppressedBy)
      const reported = reportedBy === "" ? [] : expectedAnnotations(reportedBy)
      expect(suppressed.filter((annotation) => !covered(doc, annotation))).toEqual([])
      expect(reported.filter((annotation) => covered(doc, annotation))).toEqual([])
      expect(suppressed.length + reported.length).toBeGreaterThan(0)
    },
  )

  it("covers the ignores of the group and trailing-comment modules", async () => {
    const group = await load(join(BUF, "testdata/lint/comment_ignores_group"))
    for (const line of [7, 15]) expect(covered(group, { file: "a.proto", line, rule: "FIELD_NOT_REQUIRED" })).toBe(true)
    const trailing = await load(join(BUF, "testdata/lint/comment_ignores_with_trailing_comment"))
    expect(covered(trailing, { file: "a.proto", line: 4, rule: "PACKAGE_DIRECTORY_MATCH" })).toBe(true)
    const multiple = await load(join(BUF, "testdata/lint/comment_ignores_multiple_fails"))
    expect(covered(multiple, { file: "a.proto", line: 4, rule: "PACKAGE_DIRECTORY_MATCH" })).toBe(true)
  })

  it("strips ignore lines from descriptions, so they do not count as comments", async () => {
    const doc = await load(join(BUF, "testdata/lint/comment_ignores_on"))
    expect(JSON.stringify(doc.data)).not.toMatch(/buf:lint:ignore/)
  })

  it("reads module configuration and ignore paths of buf's ignores testdata", async () => {
    const v1 = await findProtoModules(join(BUF, "testdata/lint/ignores2"))
    expect(v1.map((module) => module.lint?.ignore)).toEqual([["buf/bar/bar2.proto", "buf/foo"]])
    const v1beta1 = await findProtoModules(join(BUF, "testdata/lint/ignores3"))
    expect(v1beta1[0]?.lint?.ignoreOnly).toEqual({
      ENUM_PASCAL_CASE: ["buf/bar/bar.proto", "buf/foo/bar", "buf/foo/bar"],
      MESSAGE_PASCAL_CASE: ["buf/bar/bar.proto"],
      STYLE_BASIC: ["buf/foo/bar"],
    })
    const v2 = await findProtoModules(join(BUF, "testdata/lint/v2/ignores"))
    expect(
      v2.map((module) => [module.directory.split("/").pop(), module.lint?.ignore, module.lint?.ignoreOnly]),
    ).toEqual([
      ["ignores1", undefined, undefined],
      ["ignores2", ["bar2/bar2.proto", "foo2"], undefined],
      [
        "ignores3",
        undefined,
        {
          BASIC: ["foo3/bar"],
          ENUM_PASCAL_CASE: ["bar3/bar.proto", "foo3/bar"],
          MESSAGE_PASCAL_CASE: ["bar3/bar.proto"],
        },
      ],
    ])
    for (const module of v2) {
      const doc = await loadProtoModule(module)
      expect(doc.ownFiles.every((file) => file.startsWith(module.directory))).toBe(true)
    }
  })
})
