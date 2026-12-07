// The example rules of design 04 §4.2, written as in the design, loaded from a `aspec-lint.yaml` and run through the
// adapters, the resolver and the engine on an OpenAPI, an AsyncAPI and a protobuf document: every result at the
// written path of its node (the member that holds the value, or the node a key names), with its range in the file.

import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { loadProtoModule, memoryProtoIO } from "../../src/parse/index.ts"
import type { LintResult } from "../../src/core/index.ts"
import { lint } from "../../src/engine/index.ts"
import { bundle } from "../../src/resolve/index.ts"
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test"
import { loadRuleset, type LoadedRuleset } from "../../src/config/index.ts"
import { lintText, materialize, removeDirectory } from "./support/fixtures.ts"

const EXAMPLES = `# conventions/naming.yaml (design 04 §4.2)
rules:
  operation-name-camel-case:
    description: Operation identifiers are camelCase, so generated clients get idiomatic method names.
    on: Operation                       # canonical kind: OpenAPI, AsyncAPI and proto rpcs
    formats: [openapi, asyncapi]        # rpc names follow proto style instead (next rule)
    then: { property: name, casing: camel }
    severity: error

  rpc-name-pascal-case:
    on: proto:Method
    then: { property: name, casing: pascal }
    severity: error

  field-name-style:
    description: Field names follow the wire convention of the format.
    on: Field
    then:
      - { formats: [openapi, asyncapi], property: name, casing: camel }
      - { formats: [protoapi], property: name, casing: snake }

  everything-documented:
    on: [Operation, Type, Field, EnumValue]
    when: { not: { deprecated: true } }
    then: { property: description, minLength: 10 }
    severity: warn
    category: documentation

  deprecation-has-sunset:
    description: Deprecated operations announce when they will be removed.
    on: oas:Operation
    when: { deprecated: true }
    then: { field: x-sunset, format: date }
    severity: error

  ids-are-uuids:
    on: Field
    when: { name: { pattern: "^(id|.*_id|.*Id)$" } }
    then: { property: type, schema: { enum: [string] } }

  unique-operation-names:
    on: Operation
    then: { property: name, unique: Api }   # collector rule: unique within the API
`

const OPENAPI = `openapi: 3.1.0
info:
  title: Pets
  version: 1.0.0
paths:
  /pets:
    get:
      operationId: list_pets
      description: Lists every pet of the shop.
      responses:
        '200':
          description: OK
    post:
      operationId: list_pets
      deprecated: true
      x-sunset: next year
      responses:
        '201':
          description: Created
components:
  schemas:
    Pet:
      description: A pet of the shop.
      properties:
        petId:
          type: integer
          description: Short.
        nick_name:
          type: string
          description: The name the pet answers to.
`

const ASYNCAPI = `asyncapi: 3.0.0
info:
  title: Shop events
  version: 1.0.0
channels:
  orders:
    address: orders
    messages:
      orderCreated:
        payload:
          description: An order was created.
          type: object
          properties:
            order_id:
              type: string
              description: The order's identifier.
operations:
  OnOrderCreated:
    action: receive
    description: Reacts to new orders.
    channel:
      $ref: '#/channels/orders'
`

const PROTO = `syntax = "proto3";
package shop.v1;

// The shop service manages orders.
service ShopService {
  // Lists the orders of a shop.
  rpc list_orders(ListOrdersRequest) returns (ListOrdersResponse);
}

// Request message for ListOrders.
message ListOrdersRequest {
  // Size.
  int32 pageSize = 1;
  // The shop whose orders are listed.
  int64 shop_id = 2;
}

// Response message for ListOrders.
message ListOrdersResponse {}
`

/** `code line:character path message` of each result. */
const brief = (results: readonly LintResult[]): string[] =>
  results.map(
    (r) =>
      `${r.code} ${r.range.start.line}:${r.range.start.character} ${r.path.join("/")} ${r.message} [${r.severity}]`,
  )

let base = ""
let loaded: LoadedRuleset

beforeAll(async () => {
  base = materialize({ "conventions/naming.yaml": EXAMPLES, "openapi.yaml": OPENAPI, "asyncapi.yaml": ASYNCAPI })
  writeFileSync(join(base, "aspec-lint.yaml"), "extends: [./conventions]\n")
  loaded = await loadRuleset(join(base, "aspec-lint.yaml"))
})

afterAll(() => {
  removeDirectory(base)
})

const lintFile = async (name: string): Promise<string[]> => {
  const source = join(base, name)
  return brief(await lintText(loaded, readFileSync(source, "utf8"), source, { root: base }))
}

describe("the declarative rules of design 04 §4.2", () => {
  it("load from the rule file a configuration extends", () => {
    expect(Object.keys(loaded.ruleset.rules)).toEqual([
      "operation-name-camel-case",
      "rpc-name-pascal-case",
      "field-name-style",
      "everything-documented",
      "deprecation-has-sunset",
      "ids-are-uuids",
      "unique-operation-names",
    ])
    expect(loaded.files).toEqual([join(base, "aspec-lint.yaml"), join(base, "conventions/naming.yaml")])
    expect(loaded.ruleset.rules["everything-documented"]?.categories).toEqual(["documentation"])
  })

  it("run on OpenAPI", async () => {
    expect(await lintFile("openapi.yaml")).toEqual([
      "operation-name-camel-case 7:19 paths//pets/get/operationId Operation identifiers are camelCase, so generated clients get idiomatic method names. [0]",
      "operation-name-camel-case 13:19 paths//pets/post/operationId Operation identifiers are camelCase, so generated clients get idiomatic method names. [0]",
      'unique-operation-names 13:19 paths//pets/post/operationId "list_pets" must be unique in the API (also at #/paths/~1pets/get/operationId) [1]',
      "deprecation-has-sunset 15:16 paths//pets/post/x-sunset Deprecated operations announce when they will be removed. [0]",
      'ids-are-uuids 25:16 components/schemas/Pet/properties/petId/type "type" property must be equal to one of the allowed values: "string". Did you mean "string"? [1]',
      'everything-documented 26:23 components/schemas/Pet/properties/petId/description "description" property must have a length of at least 10 [1]',
      "field-name-style 27:18 components/schemas/Pet/properties/nick_name Field names follow the wire convention of the format. [1]",
    ])
  })

  it("run on AsyncAPI", async () => {
    expect(await lintFile("asyncapi.yaml")).toEqual([
      "field-name-style 13:21 channels/orders/messages/orderCreated/payload/properties/order_id Field names follow the wire convention of the format. [1]",
      "operation-name-camel-case 17:17 operations/OnOrderCreated Operation identifiers are camelCase, so generated clients get idiomatic method names. [0]",
    ])
  })

  it("run on protobuf", async () => {
    const io = memoryProtoIO({ "/ws/shop/v1/shop.proto": PROTO })
    const module = { directory: "/ws", roots: ["/ws"], files: ["/ws/shop/v1/shop.proto"], importPaths: [] }
    const document = await loadProtoModule(module, { io })
    const bundled = await bundle(document, { readFile: async () => "", parse: () => document })
    const results = await lint(bundled, loaded.forSource(document.source))
    expect(brief(results)).toEqual([
      "rpc-name-pascal-case 6:2 services/shop.v1.ShopService/methods/list_orders must be pascal case [0]",
      'everything-documented 12:2 components/messages/shop.v1.ListOrdersRequest/properties/pageSize/description "description" property must have a length of at least 10 [1]',
      "field-name-style 12:2 components/messages/shop.v1.ListOrdersRequest/properties/pageSize Field names follow the wire convention of the format. [1]",
      'ids-are-uuids 14:2 components/messages/shop.v1.ListOrdersRequest/properties/shop_id/type "type" property must be equal to one of the allowed values: "string". Did you mean "string"? [1]',
    ])
  })
})
