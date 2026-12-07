// What the Redocly profile adds to a report besides its place and message: Redocly's `suggest` ("Did you mean") and
// a `reference` of its own where the rule's documentation page differs (an alias's page, AsyncAPI's page).

import { describe, expect, it } from "vite-plus/test"
import { REDOCLY, run, runRule } from "../native-c4c-support.ts"
import { redoclyRule } from "../../../src/rules/assert/redocly/rule.ts"
import { operationSecurityDefined } from "../../../src/rules/native/meta/security.ts"
import { operationSecurityRequired } from "../../../src/rules/native/meta/security-required.ts"
import { documentSchema } from "../../../src/rules/native/schema/document-schema.ts"
import { validMediaExample } from "../../../src/rules/native/schema/examples/media-examples.ts"

const EXTRAS = { extras: true }
const DOCS = "https://redocly.com/docs/cli/rules"
const SCOPES = { profile: "redocly" as const, options: {}, facets: ["scopes"], alias: "security-scopes-defined" }

describe("Redocly's suggestions", () => {
  it("name the members and enum values a struct problem may have meant", () => {
    const doc = {
      openapi: "3.0.3",
      info: { title: "T", version: "1", descriptio: "d" },
      paths: {
        "/a": { get: { parameters: [{ name: "p", in: "querry" }], responses: { "200": { description: "ok" } } } },
      },
    }
    const lines = run(documentSchema, doc, REDOCLY, EXTRAS)
    expect(lines.find((line) => line.includes("descriptio"))).toMatch(/suggest=description$/)
    expect(lines.find((line) => line.includes("/in "))).toMatch(/suggest=query$/)
  })

  it("list an enum's values for an example value, and link the parameter rule's own page", () => {
    const doc = {
      openapi: "3.0.3",
      info: { title: "T", version: "1" },
      paths: {
        "/a": {
          get: {
            parameters: [{ name: "p", in: "query", schema: { enum: [1, 2, { a: 1 }] }, example: 3 }],
            responses: { "200": { description: "ok" } },
          },
        },
      },
    }
    const request = {
      profile: "redocly" as const,
      options: {},
      facets: ["parameter"],
      alias: "no-invalid-parameter-examples",
    }
    expect(run(validMediaExample, doc, request, EXTRAS)).toEqual([
      '/paths//a/get/parameters/0/example Example value must conform to the schema: must be equal to one of the allowed values "1", "2", "[object Object]". </paths//a/get/parameters/0> suggest=1|2|{"a":1}',
    ])
    expect(validMediaExample.create(request).documentationUrl).toBe(`${DOCS}/oas/no-invalid-parameter-examples`)
    expect(validMediaExample.create({ ...request, facets: ["media-type"], alias: null }).documentationUrl).toBe(
      `${DOCS}/oas/no-invalid-media-type-examples`,
    )
  })

  it("name the declared scopes a requirement's scope may have meant, with the scopes rule's page", () => {
    const doc = {
      openapi: "3.0.3",
      info: { title: "T", version: "1" },
      security: [{ auth: ["raed"] }],
      paths: {},
      components: {
        securitySchemes: {
          auth: { type: "oauth2", flows: { implicit: { authorizationUrl: "https://x", scopes: { read: "r" } } } },
        },
      },
    }
    expect(runRule(operationSecurityDefined.create(SCOPES), doc, EXTRAS)).toEqual([
      `/security/0/auth/0 The "raed" scope is not defined in the "auth" security scheme. suggest=read docs=${DOCS}/common/security-scopes-defined`,
    ])
  })

  it("name the available scopes of an AsyncAPI 3 scheme", () => {
    const doc = {
      asyncapi: "3.0.0",
      info: { title: "T", version: "1" },
      operations: {
        o: {
          action: "send",
          channel: { $ref: "#/channels/c" },
          security: [
            {
              type: "oauth2",
              flows: { implicit: { authorizationUrl: "https://x", availableScopes: { read: "r" } } },
              scopes: ["raed"],
            },
          ],
        },
      },
      channels: { c: {} },
    }
    expect(runRule(operationSecurityDefined.create(SCOPES), doc, EXTRAS).join("\n")).toContain(
      `suggest=read docs=${DOCS}/common/security-scopes-defined`,
    )
  })

  it("come from a configurable rule's `suggest`", () => {
    const { rule } = redoclyRule({
      id: "rule/a",
      definition: { subject: { type: "Info" }, assertions: { required: ["license"] }, suggest: ["add a license", 1] },
      versions: ["oas3_0"],
    })
    const doc = { openapi: "3.0.3", info: { title: "T", version: "1" }, paths: {} }
    expect(rule === undefined ? [] : runRule(rule, doc, EXTRAS)).toEqual([
      "/info rule/a failed because the Info didn't meet the assertions: license is required (key) suggest=add a license",
    ])
  })
})

describe("Redocly's own references", () => {
  it("link AsyncAPI's security-defined page for an AsyncAPI operation", () => {
    const doc = {
      asyncapi: "2.6.0",
      info: { title: "T", version: "1" },
      channels: { c: { subscribe: { message: { payload: {} } } } },
    }
    const request = { profile: "redocly" as const, options: {}, facets: [null], alias: "security-defined" }
    expect(runRule(operationSecurityRequired.create(request), doc, EXTRAS)).toEqual([
      `/channels/c/subscribe Every operation should have security defined on it. (key) docs=${DOCS}/async/security-defined`,
    ])
  })
})
