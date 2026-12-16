// Test support for the assertion engine (imported by the tests only): runs a declarative rule over the model crawl
// as the engine does (each node once per rule, `check` with the rule's state) and lists the reports.

import type { RunDocument, JsonPath, ModelNode, NativeReport, WrittenReference } from "../../src/core/index.ts"
import { buildModel, detectFormats } from "../../src/model/index.ts"
import { declarativeRule, type DeclarativeRuleDefinition } from "../../src/rules/assert/rule.ts"

const pointer = (path: JsonPath): string => path.map((segment) => `/${String(segment)}`).join("")

/** `pointer message` per report of the rule on `data`, in crawl order; repeats dropped (the engine's de-duplication:
 * a definition reached from several scopes is checked once per scope). */
export const run = (
  definition: Omit<DeclarativeRuleDefinition, "name">,
  data: unknown,
  writtenRef?: (at: ModelNode | JsonPath) => WrittenReference | undefined,
): string[] => {
  const rule = declarativeRule({ name: "r", ...definition })
  const formats = detectFormats(data)
  const state = rule.create?.()
  const reports: string[] = []
  let current: ModelNode | undefined
  const document = { formats } as unknown as RunDocument
  const context = {
    report: (report: NativeReport) => {
      reports.push(`${pointer([...(current?.path ?? []), ...(report.path ?? [])])} ${report.message}`)
    },
    options: {},
    document,
    root: data,
    nodes: () => [],
    ...(writtenRef === undefined ? {} : { writtenRef }),
  }
  buildModel(data, formats).visit((node) => {
    if (!(rule.on ?? []).includes(node.kind) && !node.canonical.some((kind) => (rule.on ?? []).includes(kind))) return
    current = node
    rule.check?.(node, context, state ?? { root: undefined, referenced: undefined, unique: new Map() })
  })
  return [...new Set(reports)]
}

/** An OpenAPI 3.1 document with the given paths and components. */
export const oas = (
  paths: unknown,
  components: unknown = {},
  info: unknown = { title: "T", version: "1" },
): unknown => ({
  openapi: "3.1.0",
  info,
  paths,
  components,
})

/** A small ProtoAPI document: one service with two methods, two messages. */
export const proto = (): unknown => ({
  protoapi: "0.1",
  files: { "shop/v1/shop.proto": { syntax: "proto3", package: "shop.v1" } },
  services: {
    "shop.v1.Shop": {
      title: "Shop",
      file: "shop/v1/shop.proto",
      methods: {
        GetPet: {
          description: "Gets a pet.",
          options: { deprecated: true },
          request: { schema: { $ref: "#/components/messages/shop.v1.GetPetRequest" } },
          response: { schema: { $ref: "#/components/messages/shop.v1.Pet" } },
          http: { method: "GET", path: "/v1/pets/{id}" },
        },
        get_pet: {
          deprecation: {},
          request: { schema: { $ref: "#/components/messages/shop.v1.GetPetRequest" }, stream: true },
          response: { schema: { $ref: "#/components/messages/shop.v1.Pet" } },
        },
      },
    },
  },
  components: {
    messages: {
      "shop.v1.Pet": {
        title: "Pet",
        file: "shop/v1/shop.proto",
        type: "object",
        properties: {
          id: { number: 1, type: "int64", required: true, description: "Unique id." },
          name: { number: 2, type: "string", presence: "explicit" },
        },
      },
      "shop.v1.GetPetRequest": {
        file: "shop/v1/shop.proto",
        type: "object",
        properties: { id: { number: 1, type: "int64" } },
      },
      "shop.v1.Orphan": { file: "shop/v1/shop.proto", type: "object", properties: {} },
    },
  },
})
