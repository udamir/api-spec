import { describe, expect, it } from "vite-plus/test"
import { oas2, oas3, run } from "../../native-meta-support.ts"
import {
  oas2AnyOf,
  oas2ApiHost,
  oas2ApiSchemes,
  oas2Discriminator,
  oas2OneOf,
  oas2OperationFormDataConsumeCheck,
  oas3CallbacksInCallbacks,
  oas3_1CallbacksInWebhook,
  oas3_1ServersInWebhook,
  oas3_2NoDeprecatedXmlAttribute,
} from "../../../../src/rules/native/spectral/openapi.ts"

describe("oas2-api-host, oas2-api-schemes", () => {
  it("report a missing or falsy host at the closest node", () => {
    expect(run(oas2ApiHost, oas2())).toEqual([' API has no "host"'])
    expect(run(oas2ApiHost, oas2({ host: "" }))).toEqual(['/host API has no "host"'])
    expect(run(oas2ApiHost, oas2({ host: { $ref: "#/x" }, x: "h" }))).toEqual([])
  })

  it("report schemes that are missing, empty, not an array or not strings (the first item)", () => {
    const message = 'API "schemes" is missing, empty or not an array of strings'
    expect(run(oas2ApiSchemes, oas2())).toEqual([` ${message}`])
    expect(run(oas2ApiSchemes, oas2({ schemes: [] }))).toEqual([`/schemes ${message}`])
    expect(run(oas2ApiSchemes, oas2({ schemes: "https" }))).toEqual([`/schemes ${message}`])
    expect(run(oas2ApiSchemes, oas2({ schemes: ["https", 1, 2] }))).toEqual([`/schemes/1 ${message}`])
    expect(run(oas2ApiSchemes, oas2({ schemes: ["https", { $ref: "#/s" }], s: "http" }))).toEqual([])
  })
})

const definitions = (schema: unknown) => oas2({ definitions: { Pet: schema, Plain: "text" } })

const operation = (rest: Record<string, unknown>) => oas2({ paths: { "/a": { post: rest, get: "x" } } })

describe("oas2-discriminator", () => {
  it("reports a discriminator that is not a required property", () => {
    expect(run(oas2Discriminator, definitions({ discriminator: "kind" }))).toEqual([
      '/definitions/Pet Discriminator property is not defined in the schema\'s "properties"',
      '/definitions/Pet Discriminator property is not in the schema\'s "required" list',
    ])
    expect(
      run(oas2Discriminator, {
        ...(definitions({ discriminator: "kind", properties: { kind: {} }, required: { $ref: "#/r" } }) as object),
        r: ["kind"],
      }),
    ).toEqual([])
    expect(run(oas2Discriminator, definitions({ discriminator: "kind", properties: [], required: "kind" }))).toEqual([
      '/definitions/Pet/properties Discriminator property is not defined in the schema\'s "properties"',
      '/definitions/Pet/required Discriminator property is not in the schema\'s "required" list',
    ])
  })

  it("checks only definitions with a string discriminator", () => {
    expect(run(oas2Discriminator, definitions({ discriminator: 3 }))).toEqual([])
    expect(run(oas2Discriminator, definitions({ discriminator: "" }))).toEqual([])
    expect(run(oas2Discriminator, definitions(["discriminator"]))).toEqual([])
  })
})

describe("oas2-anyOf, oas2-oneOf", () => {
  it("report the keyword anywhere in the resolved tree, at its target", () => {
    const data = oas2({
      definitions: { A: { anyOf: [] }, B: { $ref: "#/definitions/A" }, C: { anyOf: { $ref: "#/x" } } },
      x: [],
      "x-list": [{ oneOf: [] }],
    })
    expect(run(oas2AnyOf, data)).toEqual([
      '/definitions/A/anyOf "anyOf" is not allowed in OpenAPI 2.0',
      '/x "anyOf" is not allowed in OpenAPI 2.0',
    ])
    expect(run(oas2OneOf, data)).toEqual(['/x-list/0/oneOf "oneOf" is not allowed in OpenAPI 2.0'])
  })
})

describe("oas3_2-no-deprecated-xml-attribute", () => {
  it("reports xml objects with attribute true and xml values that are not objects", () => {
    const data = oas3(
      {
        xml: { attribute: true },
        components: {
          schemas: {
            A: { xml: { attribute: true } },
            B: { xml: "text" },
            C: { xml: { attribute: false } },
            D: { xml: "" },
            E: { xml: { $ref: "#/x" } },
          },
        },
        x: { attribute: { $ref: "#/t" } },
        t: true,
      },
      "3.2.0",
    )
    const message = 'XML "attribute" is deprecated in OpenAPI 3.2; use "nodeType"'
    expect(run(oas3_2NoDeprecatedXmlAttribute, data)).toEqual([
      `/components/schemas/A/xml ${message}`,
      `/components/schemas/B/xml ${message}`,
      `/x ${message}`,
    ])
  })
})

describe("oas2-operation-formData-consume-check", () => {
  it("reports formData parameters without a form media type", () => {
    const form = { in: "formData", name: "f" }
    const message = 'Operation has "formData" parameters, but "consumes" has no form media type'
    expect(run(oas2OperationFormDataConsumeCheck, operation({ consumes: ["text/plain"], parameters: [form] }))).toEqual(
      [`/paths/~1a/post ${message}`],
    )
    expect(
      run(oas2OperationFormDataConsumeCheck, operation({ consumes: ["multipart/form-data"], parameters: [form] })),
    ).toEqual([])
    expect(run(oas2OperationFormDataConsumeCheck, operation({ consumes: [], parameters: ["x", 1] }))).toEqual([])
    expect(run(oas2OperationFormDataConsumeCheck, operation({ consumes: "x", parameters: [form] }))).toEqual([])
    expect(run(oas2OperationFormDataConsumeCheck, operation({ consumes: [], parameters: {} }))).toEqual([])
    expect(run(oas2OperationFormDataConsumeCheck, operation({ parameters: [form] }))).toEqual([])
  })
})

describe("callbacks and servers where OpenAPI does not allow them", () => {
  it("reports callbacks in callbacks and in webhooks, servers in webhooks", () => {
    const callback = { "{$url}": { post: { callbacks: {} } } }
    expect(run(oas3CallbacksInCallbacks, oas3({ paths: { "/a": { get: { callbacks: { c: callback } } } } }))).toEqual([
      '/paths/~1a/get/callbacks/c/{$url}/post/callbacks "callbacks" is not allowed in a callback',
    ])
    const webhooks = { webhooks: { servers: {}, hook: { post: { callbacks: {}, servers: [] } } } }
    expect(run(oas3_1CallbacksInWebhook, oas3(webhooks, "3.1.0"))).toEqual([
      '/webhooks/hook/post/callbacks "callbacks" is not allowed in a webhook',
    ])
    expect(run(oas3_1ServersInWebhook, oas3(webhooks, "3.1.0"))).toEqual([
      '/webhooks/hook/post/servers "servers" is not allowed in a webhook',
      '/webhooks/servers "servers" is not allowed in a webhook',
    ])
  })
})
