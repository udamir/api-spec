// The tree walk meets the model crawl's nodes (kind, scope, labels, path) in the same order: the model's fixtures and
// documents built for the reference cases (chains, cycles, siblings, the root, positions outside the tree, aliases).

import { describe, expect, it } from "vite-plus/test"
import { graphapiKinds } from "../../../src/kinds/index.ts"
import { arazzo1, arazzo1_1 } from "../../../src/model/index.ts"
import { modelFixture, modelLines, protoFixture, runRules, treeOf, walkLines } from "../tree.ts"

const shared = { type: "string" }
const sharedRef = { $ref: "#/components/schemas/Tag" }

const references = {
  openapi: "3.1.0",
  info: { title: "t", version: "1" },
  paths: {
    "/pets": {
      parameters: [{ $ref: "#/components/parameters/limit" }],
      get: {
        tags: ["pets"],
        responses: {
          200: {
            description: "ok",
            content: { "application/json": { schema: { $ref: "#/components/schemas/Pets" } } },
            headers: { "X-Rate": { $ref: "#/components/headers/Rate" } },
          },
          default: { $ref: "#/components/responses/Err" },
        },
        callbacks: {
          cb: {
            "{$url}": {
              post: { requestBody: { content: { "a/b": { schema: { $ref: "#/components/schemas/Pet" } } } } },
            },
          },
        },
      },
      post: { requestBody: { $ref: "#/components/requestBodies/PetBody" } },
    },
    "x-ext": { get: {} },
  },
  webhooks: {
    hook: { post: { requestBody: { content: { "a/b": { schema: { $ref: "#/components/schemas/Pet" } } } } } },
  },
  components: {
    schemas: {
      Pets: { type: "array", items: { $ref: "#/components/schemas/Pet" } },
      Pet: {
        type: "object",
        required: ["name"],
        properties: {
          name: { type: "string", enum: ["a", "b"] },
          tag: { $ref: "#/components/schemas/Tag", description: "applicator" },
          self: { $ref: "#/components/schemas/Pet" },
          root: { $ref: "#" },
          loose: { $ref: "#/x-defs/Loose" },
          aliasA: shared,
          aliasB: shared,
          refA: sharedRef,
          refB: sharedRef,
          list: [{ type: "string" }],
          primitive: true,
        },
      },
      Tag: { type: "string" },
      Chain: { $ref: "#/components/schemas/Chain2" },
      Chain2: { $ref: "#/components/schemas/Tag" },
      Missing: { $ref: "#/components/schemas/Nope" },
      External: { $ref: "other.yaml#/X" },
      Loop: { $ref: "#/components/schemas/Loop" },
      Prim: { $ref: "#/info/title" },
      Values: { enum: [{ $ref: "#/components/schemas/Values/enum/1" }, "x"] },
      Tuple: { type: "array", prefixItems: [{ type: "string" }], items: [{ type: "string" }] },
    },
    parameters: { limit: { name: "limit", in: "query", schema: { type: "integer" } } },
    headers: { Rate: { schema: { type: "integer" } } },
    responses: {
      Err: { description: "err", content: { "a/b": { schema: { $ref: "#/components/schemas/Chain" } } } },
    },
    requestBodies: { PetBody: { content: { "a/b": { schema: { $ref: "#/components/schemas/Pet" } } } } },
    pathItems: { shared: { $ref: "#/paths/~1pets" } },
  },
  "x-defs": { Loose: { type: "object" } },
  tags: [{ name: "pets" }],
}

const expectSameNodes = (data: unknown, options: { tagServices?: boolean } = {}): void => {
  const expected = modelLines(data, options)
  expect(expected.length).toBeGreaterThan(0)
  expect(walkLines(data, options.tagServices === true ? { tagServices: true } : {})).toEqual(expected)
}

describe("the tree walk meets the model's nodes", () => {
  it.each(["oas2.yaml", "oas30.yaml", "oas31.yaml", "oas32.yaml", "asyncapi2.yaml", "asyncapi3.yaml"])("%s", (name) => {
    expectSameNodes(modelFixture(name))
  })

  it("on ProtoAPI documents", () => {
    expectSameNodes(protoFixture())
  })

  it("on references: chains, cycles, siblings, the root, aliases, positions outside the tree", () => {
    expectSameNodes(references)
  })

  it("on AsyncAPI 3 operations without an action", () => {
    expectSameNodes({
      asyncapi: "3.0.0",
      info: { title: "a", version: "1" },
      operations: { op: { channel: { $ref: "#/channels/c" }, messages: [] } },
      channels: { c: { address: "c" } },
    })
  })

  it("with tags as services", () => {
    expectSameNodes(references, { tagServices: true })
  })

  it("on Arazzo documents (reusable objects and selectors picked by value)", () => {
    const arazzo = {
      arazzo: "1.1.0",
      info: { title: "a", version: "1" },
      sourceDescriptions: [{ name: "api", url: "./api.yaml", type: "openapi" }],
      workflows: [
        {
          workflowId: "w",
          inputs: { type: "object", properties: { id: { type: "string" } } },
          steps: [
            {
              stepId: "s",
              operationId: "op",
              parameters: [{ reference: "$components.parameters.p" }, { name: "q", in: "query", value: 1 }],
              onSuccess: [{ name: "end", type: "end" }, { reference: "$components.successActions.done" }],
              outputs: { a: "$response.body", b: { context: "$response.body", selector: "$.a", type: "jsonpath" } },
            },
          ],
        },
      ],
      components: { parameters: { p: { name: "p", in: "query", value: "x" } } },
    }
    const formats = [arazzo1, arazzo1_1]
    const expected = modelLines(arazzo, {}, formats)
    expect(expected).toContain("arazzo:ReusableObject - - /workflows/0/steps/0/parameters/0")
    expect(walkLines(arazzo, { tree: treeOf(arazzo, formats) })).toEqual(expected)
  })

  it("visits nothing of a document of no known API type", () => {
    expect(walkLines({ title: "plain" })).toEqual([])
    expect(modelLines({ title: "plain" })).toEqual([])
  })

  it("walks GraphAPI documents along the hand-written tree", () => {
    const doc = {
      graphapi: "1.0",
      queries: { pet: { args: { id: { type: "ID" } }, $ref: "#/components/objects/Pet" } },
      components: {
        objects: { Pet: { title: "Pet", methods: { id: { type: "ID", args: { a: {} } } } } },
        enums: { Status: { title: "Status", values: { ON: {} } } },
      },
    }
    expect(walkLines(doc, { tree: graphapiKinds() })).toEqual([
      "gql:Document - Api ",
      "gql:Operation - Operation /queries/pet",
      "gql:Argument - Field,Input /queries/pet/args/id",
      "gql:Object - Type /components/objects/Pet",
      "gql:Field - Field /components/objects/Pet/methods/id",
      "gql:Argument - Field,Input /components/objects/Pet/methods/id/args/a",
      "gql:Enum - Type,Enum /components/enums/Status",
      "gql:EnumValue - EnumValue /components/enums/Status/values/ON",
    ])
  })

  it("on references through escaped, percent-encoded and malformed pointers", () => {
    expectSameNodes({
      openapi: "3.1.0",
      info: { title: "t", version: "1" },
      components: {
        schemas: {
          "a/b c": { type: "string" },
          "t~x": { type: "integer" },
          "%E0%A4%A": { type: "boolean" },
          Escaped: { $ref: "#/components/schemas/a~1b%20c" },
          Tilde: { $ref: "#/components/schemas/t~0x" },
          Malformed: { $ref: "#/components/schemas/%E0%A4%A" },
          Through: { $ref: "#/info/title/x" },
          Undefined: { $ref: "#/x-undefined" },
          NoSlash: { $ref: "#info" },
        },
      },
      "x-undefined": undefined,
    })
  })

  it("skips containers whose children have no state (prune), with the same visits", () => {
    let visits = 0
    const rule = {
      id: "lists",
      severity: "hint" as const,
      paths: {
        openapi: {
          "/x-lists": {
            "/*": {
              visit: () => {
                visits++
              },
            },
          },
        },
      },
    }
    const doc = { openapi: "3.1.0", info: { title: "t", version: "1" }, "x-lists": [[1, 2], [3], { a: 1 }, { b: 2 }] }
    runRules([rule], doc)
    expect(visits).toBe(4)
  })

  it("walks deep documents without recursion", () => {
    let deep: Record<string, unknown> = { type: "string" }
    for (let i = 0; i < 20_000; i++) deep = { type: "object", properties: { p: deep } }
    const doc = { openapi: "3.1.0", info: { title: "d", version: "1" }, components: { schemas: { Deep: deep } } }
    let visits = 0
    runRules(
      [
        {
          id: "count",
          severity: "hint",
          kinds: ["oas:Schema"],
          once: false,
          visit: () => {
            visits++
          },
        },
      ],
      doc,
    )
    expect(visits).toBe(20_001)
  })
})
