// The proto adapter on real modules: the H5 fixtures of speclint-poc (locations of elements and build issues) and
// buf's lint testdata (ASPEC_LINT_TEST_CORPUS/buf, Apache-2.0, read in place): module configuration and ignore paths,
// and comment ignores, which are buf's own and give no directive here.

import { existsSync } from "node:fs"
import { join } from "node:path"
import type { JsonPath } from "../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import type { ProtoDocument } from "../../src/parse/proto/document.ts"
import { loadProtoModule } from "../../src/parse/proto/module.ts"
import { findProtoModules } from "../../src/parse/proto/modules.ts"
import { TEST_CORPUS } from "../support/siblings.ts"

const POC = process.env["ASPEC_LINT_POC"] ?? "/Users/damiryusipov/devProjects/jsProjects/github/speclint-poc/fixtures"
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

const COMMENT_IGNORE_MODULES = [
  "comment_ignores_on",
  "comment_ignores_cascade_on",
  "comment_ignores_group",
  "comment_ignores_with_trailing_comment",
]

describe.skipIf(!existsSync(BUF))("buf lint testdata", () => {
  it("leaves buf's own comment ignores to buf: no directive, descriptions as written", async () => {
    for (const module of COMMENT_IGNORE_MODULES) {
      const doc = await load(join(BUF, "testdata/lint", module))
      expect(doc.directives).toEqual([])
    }
    const doc = await load(join(BUF, "testdata/lint/comment_ignores_on"))
    expect(JSON.stringify(doc.data)).toMatch(/buf:lint:ignore/)
  })

  it("reads the modules of buf's ignores testdata (v1, v1beta1 and v2 configurations)", async () => {
    const v1 = await findProtoModules(join(BUF, "testdata/lint/ignores2"))
    expect(v1.map((module) => module.directory.split("/").pop())).toEqual(["ignores2"])
    const v1beta1 = await findProtoModules(join(BUF, "testdata/lint/ignores3"))
    expect(v1beta1.map((module) => module.directory.split("/").pop())).toEqual(["ignores3"])
    const v2 = await findProtoModules(join(BUF, "testdata/lint/v2/ignores"))
    expect(v2.map((module) => module.directory.split("/").pop())).toEqual(["ignores1", "ignores2", "ignores3"])
    for (const module of v2) {
      const doc = await loadProtoModule(module)
      expect(doc.ownFiles.every((file) => file.startsWith(module.directory))).toBe(true)
    }
  })
})
