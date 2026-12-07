import { describe, expect, it } from "vite-plus/test"
import { run, REDOCLY } from "../../native-c4c-support.ts"
import { documentSchema } from "../../../../src/rules/native/schema/document-schema.ts"
import {
  NATIVE_MESSAGES,
  REDOCLY_MESSAGES,
  typeLabel,
} from "../../../../src/rules/native/schema/document-schema-messages.ts"
import { resolveTreeRef } from "../../../../src/rules/native/schema/document-schema-refs.ts"
import { checkNode, type StructProblem } from "../../../../src/rules/native/schema/document-schema-struct.ts"
import { treeOf, versionOf, type TreeVersion } from "../../../../src/rules/native/schema/document-schema-trees.ts"
import {
  byMember,
  isMappingRef,
  normalizeTypes,
  type NormalizedNodeType,
  type NormalizedPropType,
} from "../../../../src/rules/native/schema/document-schema-types.ts"
import { walkDocument, type Visit } from "../../../../src/rules/native/schema/document-schema-walk.ts"

const TYPE_TREE = { options: { validator: "type-tree" } }

const oas = (version: string, extra: Record<string, unknown>): unknown => ({
  openapi: version,
  info: { title: "T", version: "1" },
  paths: {},
  ...extra,
})

const create = (options: Record<string, unknown>) => () =>
  documentSchema.create({ profile: "native", options, facets: [null] })

const visit = (node: unknown, type: NormalizedNodeType, key: string | number = "k"): Visit => ({
  node,
  type,
  path: [],
  rawPath: [],
  key,
  ignore: () => undefined,
})
const problems = (target: Visit, messages = REDOCLY_MESSAGES): string[] => {
  const found: StructProblem[] = []
  checkNode(target, { resolve: (value) => value, booleanSchemas: false, messages, report: (p) => found.push(p) })
  return found.map((problem) => `${problem.path.join("/")} ${problem.message}`)
}

describe("document-schema, Redocly profile", () => {
  it("reports Redocly's struct problems at Redocly's places", () => {
    const doc = {
      openapi: "3.0.3",
      info: { title: 1, version: "1", contact: "c", "x-ok": 1, foo: 2 },
      tags: { a: 1 },
      paths: {
        "/a": {
          parameters: [{ name: "p", in: "nowhere", schema: { type: "string" } }],
          get: { responses: { "200": { description: "ok" } }, tags: ["a", 1] },
        },
      },
      components: {
        schemas: {
          A: { type: "objekt", minLength: -1, items: true, required: "x" },
          B: { $ref: "#/components/schemas/A", description: "d" },
          C: { $ref: "#/components/requestBodies/R" },
        },
        requestBodies: { R: { content: {} } },
        securitySchemes: { k: { type: "apiKey", name: "k", in: "header", flows: {}, bearerFormat: "x" } },
      },
      "x-webhooks": { hook: { post: { responses: 1 } } },
    }
    expect(run(documentSchema, doc, REDOCLY)).toMatchInlineSnapshot(`
      [
        "/info/title Expected type \`string\` but got \`integer\`.",
        "/info/foo Property \`foo\` is not expected here. (key)",
        "/info/contact Expected type \`Contact\` (object) but got \`string\`",
        "/tags Expected type \`TagList\` (array) but got \`object\`",
        "/paths//a/parameters/0/in \`in\` can be one of the following only: "query", "header", "path", "cookie".",
        "/paths//a/get/tags/1 Expected type \`string\` but got \`integer\`.",
        "/components/schemas/A/type \`type\` can be one of the following only: "object", "array", "string", "number", "integer", "boolean".",
        "/components/schemas/A/minLength The value of the minLength field must be greater than or equal to 0",
        "/components/schemas/A/required Expected type \`array\` but got \`string\`.",
        "/components/schemas/A/items Expected type \`Schema\` (object) but got \`boolean\`",
        "/components/requestBodies/R/content Property \`content\` is not expected here. (key) </components/schemas/C>",
        "/components/securitySchemes/k/flows The field \`flows\` is not allowed here. (key)",
        "/components/securitySchemes/k/bearerFormat The field \`bearerFormat\` is not allowed here. (key)",
        "/x-webhooks/hook/post/responses Expected type \`Responses\` (object) but got \`integer\`",
      ]
    `)
  })

  it("follows references through references, keeps composed hops and skips loops and other files", () => {
    const doc = oas("3.1.0", {
      components: {
        schemas: {
          A: { $ref: "#/components/schemas/B", title: 1 },
          B: { $ref: "#/components/schemas/C", description: 2 },
          C: { type: "string", deprecated: "no" },
          D: { $ref: "#/components/schemas/D" },
          E: { $ref: "other.yaml#/X" },
          F: { $ref: "#/components/schemas/G/properties/a" },
          G: { $ref: "#/components/schemas/H" },
          H: { properties: { a: { type: 1 } } },
          I: true,
          J: { items: [{ $ref: "#/components/schemas/K/0" }] },
          K: [{ maximum: "x" }],
          L: { $ref: "#/components/schemas/K/9" },
          M: { $ref: "#/components/schemas/D/x" },
          N: { $ref: "#/components/schemas/~1~0%41" },
        },
      },
    })
    expect(run(documentSchema, doc, REDOCLY)).toMatchInlineSnapshot(`
      [
        "/components/schemas/C/deprecated Expected type \`boolean\` but got \`string\`. </components/schemas/A>",
        "/components/schemas/H/properties/a/type \`type\` can be one of the following only: "object", "array", "string", "number", "integer", "boolean", "null". </components/schemas/F>",
        "/components/schemas/J/items Expected type \`Schema\` (object) but got \`array\`",
        "/components/schemas/K Expected type \`Schema\` (object) but got \`array\`",
      ]
    `)
  })

  it("visits a place reported as the wrong type once for every type", () => {
    const doc = oas("3.0.0", {
      paths: { "/a": { get: { responses: { "200": { $ref: "#/components/schemas/S" } } } } },
      components: { schemas: { S: { description: 1 } } },
    })
    expect(run(documentSchema, doc, REDOCLY)).toMatchInlineSnapshot(`
      [
        "/components/schemas/S/description Expected type \`string\` but got \`integer\`. </paths//a/get/responses/200>",
      ]
    `)
  })

  it("checks AsyncAPI 2 and 3 and OpenAPI 2.0 and 3.2", () => {
    const async2 = {
      asyncapi: "2.6.0",
      info: { title: "t", version: "1" },
      channels: { c: { bindings: { http: { foo: 1 } } } },
      components: { securitySchemes: { s: { type: "httpApiKey", name: "n" } } },
    }
    const async3 = {
      asyncapi: "3.0.0",
      info: { title: "t", version: "1" },
      channels: { c: { address: null, messages: { m: { payload: { schema: {}, schemaFormat: 1 } } } } },
    }
    const swagger = {
      swagger: "2.0",
      info: { title: "t", version: "1" },
      paths: { "/a": { get: { parameters: [{ in: "body", name: "b" }, { in: "query", type: "array" }, {}] } } },
      securityDefinitions: { o: { type: "oauth2", flow: "implicit", tokenUrl: "t" } },
    }
    const oas32 = oas("3.2.0", {
      components: { securitySchemes: { d: { type: "oauth2", flows: "deviceAuthorization", scopes: {} } } },
    })
    expect([async2, async3, swagger, oas32].map((doc) => run(documentSchema, doc, REDOCLY))).toMatchInlineSnapshot(`
      [
        [
          "/channels/c/bindings/http/foo Property \`foo\` is not expected here. (key)",
          "/components/securitySchemes/s The field \`in\` must be present on this level. (key)",
        ],
        [
          "/channels/c/address Expected type \`string\` but got \`null\`.",
          "/channels/c/messages/m/payload/schemaFormat Expected type \`string\` but got \`integer\`.",
        ],
        [
          "/paths//a/get The field \`responses\` must be present on this level. (key)",
          "/paths//a/get/parameters/0 The field \`schema\` must be present on this level. (key)",
          "/paths//a/get/parameters/1 The field \`name\` must be present on this level. (key)",
          "/paths//a/get/parameters/1 The field \`items\` must be present on this level. (key)",
          "/paths//a/get/parameters/2 The field \`name\` must be present on this level. (key)",
          "/paths//a/get/parameters/2 The field \`in\` must be present on this level. (key)",
          "/securityDefinitions/o The field \`authorizationUrl\` must be present on this level. (key)",
          "/securityDefinitions/o The field \`scopes\` must be present on this level. (key)",
          "/securityDefinitions/o/tokenUrl The field \`tokenUrl\` is not allowed here. (key)",
        ],
        [
          "/components/securitySchemes/d/scopes Property \`scopes\` is not expected here. (key)",
          "/components/securitySchemes/d/flows Expected type \`OAuth2Flows\` (object) but got \`string\`",
        ],
      ]
    `)
  })

  it("walks discriminator mapping values and list items as references to their schemas", () => {
    const doc = oas("3.0.3", {
      components: {
        schemas: {
          A: { discriminator: { propertyName: "k", mapping: { b: "#/components/schemas/B", c: "C" } } },
          B: { type: 1 },
        },
      },
    })
    expect(run(documentSchema, doc, REDOCLY)).toMatchInlineSnapshot(`
      [
        "/components/schemas/B/type \`type\` can be one of the following only: "object", "array", "string", "number", "integer", "boolean". </components/schemas/A/discriminator/mapping/b>",
      ]
    `)
    const target: NormalizedNodeType = { name: "Target", properties: { a: { type: "string" } } }
    const root: NormalizedNodeType = {
      name: "Root",
      properties: { list: { name: "List", properties: {}, items: { type: "string", directResolveAs: target } } },
    }
    const other: NormalizedNodeType = {
      name: "Root",
      properties: {
        plain: { name: "Plain", properties: {}, items: { type: "string" } },
        chosen: { name: "Chosen", properties: {}, items: (value) => (value === 1 ? target : undefined) },
        composed: target,
      },
    }
    const seen: string[] = []
    const record = (item: Visit) => seen.push(`${item.type.name} ${item.path.join("/")}`)
    walkDocument({ list: ["#/t"], t: { a: 1 } }, root, record)
    walkDocument({ plain: ["x"], chosen: [1, 2], composed: { $ref: "#/s", a: 2 }, s: "text" }, other, record)
    expect(seen).toMatchInlineSnapshot(`
      [
        "Root ",
        "List list",
        "Target t",
        "Root ",
        "Plain plain",
        "Chosen chosen",
        "Target chosen/0",
        "Target s",
      ]
    `)
  })

  it("walks the declared members in the tree's order, also of a type that declares more than 64", () => {
    const leaf: NormalizedNodeType = { name: "Leaf", properties: {} }
    const names = Array.from({ length: 70 }, (_, index) => `m${index}`)
    const wide: NormalizedNodeType = {
      name: "Wide",
      properties: Object.fromEntries(names.map((name) => [name, leaf])),
      extensionsPrefix: "x-",
    }
    const narrow: NormalizedNodeType = { name: "Narrow", properties: { m0: leaf, m31: leaf, m33: leaf, m63: leaf } }
    const root: NormalizedNodeType = {
      name: "Root",
      properties: {
        wide,
        narrow: { ...narrow, properties: Object.fromEntries(names.slice(0, 64).map((n) => [n, leaf])) },
      },
    }
    // a member set to undefined (a document built in code) is not walked
    const node = { x: 1, "x-a": {}, "x-b": undefined, m69: {}, m2: {}, m5: undefined, m40: {}, m0: {} }
    const seen: string[] = []
    walkDocument({ narrow: { m63: {}, m31: {}, m1: undefined, m33: {}, m0: {} }, wide: node }, root, (item) => {
      seen.push(item.path.join("/"))
    })
    expect(seen).toEqual([
      "",
      "wide",
      "wide/m0",
      "wide/m2",
      "wide/m40",
      "wide/m69",
      "wide/x-a",
      "narrow",
      "narrow/m0",
      "narrow/m31",
      "narrow/m33",
      "narrow/m63",
    ])
  })

  it("leaves documents of other versions alone", () => {
    for (const doc of [{ openapi: "4.0.0" }, { swagger: "1.2" }, { asyncapi: "1.0" }, { openapi: 3 }])
      expect(run(documentSchema, doc, REDOCLY)).toEqual([])
  })
})

describe("document-schema, native profile", () => {
  it("checks the structure by the type tree with fast-lint's messages, without x-webhooks", () => {
    const doc = {
      openapi: "3.0.3",
      info: { version: 1, description: { $ref: "#/nowhere" }, contact: "c", foo: 1 },
      tags: "t",
      paths: { "/a": { get: { responses: {}, parameters: [{ name: "p", in: "body" }] } } },
      components: {
        schemas: { S: { type: "string", pattern: "[a-", minLength: -2, enum: "x", required: [1] } },
        securitySchemes: { k: { type: "http", scheme: "basic", name: "n" } },
      },
      "x-webhooks": { hook: { post: { responses: 1 } } },
    }
    expect(run(documentSchema, doc, TYPE_TREE)).toMatchInlineSnapshot(`
      [
        "/info Info has no "title" (key)",
        "/info/version "version" is an integer, not a string",
        "/info/description "description" is an object, not a string",
        "/info/foo Info has an unknown field "foo" (key)",
        "/info/contact "contact" is a string, not an object",
        "/tags "tags" is a string, not an array",
        "/paths//a/get/parameters/0 Parameter has neither "schema" nor "content" (key)",
        "/paths//a/get/parameters/0/in "in" is "body", not "query", "header", "path" or "cookie"",
        "/components/schemas/S/minLength "minLength" is -2, less than 0",
        "/components/schemas/S/enum "enum" is a string, not an array",
        "/components/schemas/S/required/0 Item 0 of "required" is an integer, not a string",
        "/components/securitySchemes/k/name "name" is not allowed in this security scheme (key)",
        "/components/schemas/S/pattern Pattern "[a-" is not a regular expression",
      ]
    `)
  })

  it("names null values and lists the members of which one is required", () => {
    const doc = { openapi: "3.1.0", info: { title: null, version: "1" } }
    expect(run(documentSchema, doc, TYPE_TREE)).toEqual([
      '/ Document has none of "paths", "components" or "webhooks" (key)',
      '/info/title "title" is null, not a string',
    ])
  })

  it("checks only the pattern syntax with the default JSON Schema validator, and nothing with it off", () => {
    const doc = oas("3.1.0", {
      components: { schemas: { S: { pattern: "(", properties: { a: { pattern: "^ok$" } } }, T: { pattern: 1 } } },
    })
    expect(run(documentSchema, doc)).toEqual(['/components/schemas/S/pattern Pattern "(" is not a regular expression'])
    expect(run(documentSchema, doc, { options: { patternSyntax: false } })).toEqual([])
    expect(run(documentSchema, { openapi: "9", a: { $ref: "#/a" } })).toEqual([])
    // a looping `$ref` object written at two places (a YAML alias) is reported once, where the walk meets it first
    const loop = { $ref: "#/components/schemas/L" }
    const aliased = oas("3.1.0", { components: { schemas: { L: loop, M: { items: loop }, N: { $ref: 1 } } } })
    expect(run(documentSchema, aliased)).toEqual([
      '/components/schemas/L/$ref Reference "#/components/schemas/L" loops without reaching a value',
    ])
    const shared = oas("3.0.3", {
      paths: {
        "/a": { get: { parameters: [{ name: "p", in: "query", schema: { $ref: "#/components/schemas/P" } }] } },
      },
      components: { schemas: { P: { pattern: "[" }, Q: { items: { $ref: "#/components/schemas/P" } } } },
    })
    expect(run(documentSchema, shared)).toEqual([
      '/components/schemas/P/pattern Pattern "[" is not a regular expression',
    ])
    // a definition reached first as a parameter (the `$ref` site's kind), then as a schema: reported once
    const twice = {
      swagger: "2.0",
      info: { title: "T", version: "1" },
      paths: {
        "/a": { get: { parameters: [{ $ref: "#/definitions/X" }, { $ref: "#/definitions/Y" }], responses: {} } },
      },
      definitions: { X: { type: "string", pattern: "[" }, Y: { type: "string", pattern: "^y$" } },
    }
    expect(run(documentSchema, twice)).toEqual(['/definitions/X/pattern Pattern "[" is not a regular expression'])
  })

  it("rejects invalid options", () => {
    expect(create({ nope: 1 })).toThrow('"document-schema" options: "nope" is not an option')
    expect(create({ validator: "ajv" })).toThrow('"validator" must be "json-schema" or "type-tree"')
    expect(create({ patternSyntax: "yes" })).toThrow('"patternSyntax" must be a boolean')
  })
})

describe("document-schema helpers", () => {
  it("checks list lengths, long enums, item enums, item types, patterns and lower bounds", () => {
    const list: NormalizedNodeType = { name: "Things", properties: {}, items: { type: "string" }, minItems: 2 }
    const many = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k"]
    const type: NormalizedNodeType = {
      name: "Thing",
      properties: {
        big: { enum: many },
        tags: { type: "array", items: { enum: ["x"] } },
        nums: { type: "array", items: { type: "integer" } },
        code: { type: "string", pattern: /^a+$/ },
        min: { minimum: 3 },
        list: { minimum: 3 },
        obj: { minimum: 3 },
      },
    }
    const node = { big: "z", tags: ["x", "y"], nums: [1, "2"], code: "b", min: "2", list: [2], obj: {} }
    for (const messages of [REDOCLY_MESSAGES, NATIVE_MESSAGES])
      expect([
        ...problems(visit([1], list), messages),
        ...problems(visit([1, 2, 3], { ...list, minItems: 1 }), messages),
        ...problems(visit([], { ...list, minItems: 1 }, 3), messages),
        ...problems(visit(node, type), messages),
      ]).toMatchSnapshot()
  })

  it("names types and resolves references", () => {
    expect(["Root", "SecurityScheme", "OAuth2Flows"].map(typeLabel)).toEqual([
      "Document",
      "Security scheme",
      "OAuth2 flows",
    ])
    expect(resolveTreeRef(1, { $ref: "#/a" })).toBeUndefined()
    expect(resolveTreeRef({ "%E0%A4%A": 2 }, { $ref: "#/%E0%A4%A" })?.node).toBe(2)
    expect(resolveTreeRef({ a: 1 }, { $ref: "#" })?.node).toEqual({ a: 1 })
    expect(resolveTreeRef({ a: 1 }, { $ref: "x.yaml#/a" })).toBeUndefined()
    expect(resolveTreeRef({ a: [1] }, { $ref: "#/a/0" })).toEqual({ node: 1, path: ["a", 0], hop: undefined })
    expect(isMappingRef("data:x")).toBe(true)
    expect(() => normalizeTypes({ A: { properties: { b: "B" } } })).toThrow("Unknown type name found: B")
  })

  it("chooses members by a member's value", () => {
    const choose = byMember("type", { a: ["x"], b: (value) => [String(value)] }, ["y"])
    expect([choose({ type: "a" }), choose({ type: "b" }), choose({ type: "c" }), choose("s")]).toEqual([
      ["x"],
      ["[object Object]"],
      ["y"],
      ["y"],
    ])
  })

  it("answers every field type function of every tree", () => {
    const values = [true, [], {}, { schema: {} }, "#/a", "a/b", "name", "x.yaml", 1, null]
    const keys = ["/p", "200", "default", "x-a", "name"]
    const nodes = ["apiKey", "http", "oauth2", "openIdConnect", "mutualTLS", "basic", "httpApiKey", "array", "x"]
      .flatMap((type) =>
        [
          "implicit",
          "password",
          "clientCredentials",
          "authorizationCode",
          "deviceAuthorization",
          "accessCode",
          "application",
          "x",
        ].map((flow): Record<string, string> => ({ type, flows: flow, flow, in: type === "x" ? "" : "body" })),
      )
      .concat([{ in: "query", type: "array" }, { in: "query" }])
    const samples: unknown[] = [...nodes, "s", null]
    let answers = 0
    const field = (prop: unknown): void => {
      if (typeof prop !== "function") return
      for (const value of values)
        for (const key of keys) {
          const answer: NormalizedPropType = (prop as (value: unknown, key: string) => NormalizedPropType)(value, key)
          answers += answer === undefined ? 0 : 1
        }
    }
    for (const version of ["oas2", "oas3_0", "oas3_1", "oas3_2", "async2", "async3"] as TreeVersion[])
      for (const redocly of [true, false]) {
        const seen = new Set<unknown>()
        const stack: unknown[] = [treeOf(version, redocly).Root]
        for (let type = stack.pop(); type !== undefined; type = stack.pop()) {
          if (seen.has(type) || typeof type !== "object" || type === null) continue
          seen.add(type)
          const node = type as NormalizedNodeType
          for (const prop of [...Object.values(node.properties ?? {}), node.additionalProperties, node.items]) {
            field(prop)
            if (prop !== undefined) stack.push(prop)
            if (typeof prop === "function")
              for (const value of values) {
                const answer = (prop as (value: unknown, key: string) => unknown)(value, "/p")
                if (answer !== undefined) stack.push(answer)
              }
          }
          for (const sample of samples) {
            if (typeof node.required === "function") answers += node.required(sample, "k").length
            answers += node.allowed?.(sample)?.length ?? 0
          }
        }
      }
    expect(answers).toBeGreaterThan(1000)
  })

  it("tells the version of a document", () => {
    expect(
      [
        { openapi: "3.0.1" },
        { openapi: "3.1.0" },
        { openapi: "3.2.0" },
        { openapi: "3.3.0" },
        { swagger: "2.0" },
        { swagger: 2 },
        { asyncapi: "2.6.0" },
        { asyncapi: "3.0.0" },
        { asyncapi: "1.0" },
        "x",
      ].map(versionOf),
    ).toEqual(["oas3_0", "oas3_1", "oas3_2", undefined, "oas2", undefined, "async2", "async3", undefined, undefined])
  })
})
