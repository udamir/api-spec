import { describe, expect, it } from "vite-plus/test"
import { openapi, runBoth, runNative } from "../../native-api-support.ts"
import { API_RULES } from "../../../../src/rules/native/api/registry.ts"

const rule = (id: string) => {
  const found = API_RULES[id]
  if (found === undefined) throw new Error(id)
  return found
}

describe("spec rules", () => {
  it("spec-components-invalid-map-name", () => {
    const doc = openapi("3.1.0", {
      components: {
        schemas: {
          "Bad Name": {},
          Good: {},
          "Via Ref": { $ref: "#/components/schemas/Good" },
          "Gone!": { $ref: "#/x" },
        },
        links: { "l/1": {} },
      },
    })
    expect(runBoth(rule("spec-components-invalid-map-name"), doc)).toMatchInlineSnapshot(`
      {
        "native": [
          "/components/schemas/Bad Name@key Component name "Bad Name" does not match "^[a-zA-Z0-9._-]+$"",
          "/components/schemas/Good@key Component name "Via Ref" does not match "^[a-zA-Z0-9._-]+$"",
          "/components/links/l/1@key Component name "l/1" does not match "^[a-zA-Z0-9._-]+$"",
        ],
        "redocly": [
          "/components/schemas/Bad Name@key The map key in schemas "Bad Name" does not match the regular expression "^[a-zA-Z0-9\\.\\-_]+$"",
          "/components/schemas/Good@key The map key in schemas "Via Ref" does not match the regular expression "^[a-zA-Z0-9\\.\\-_]+$"",
          "/components/links/l/1@key The map key in links "l/1" does not match the regular expression "^[a-zA-Z0-9\\.\\-_]+$"",
        ],
      }
    `)
  })

  it("spec-no-invalid-xml-combinations (3.2 only)", () => {
    const components = {
      schemas: {
        A: { xml: { nodeType: "element", attribute: true, wrapped: false } },
        B: { xml: { attribute: true } },
      },
    }
    expect(runNative(rule("spec-no-invalid-xml-combinations"), openapi("3.2.0", { components })))
      .toMatchInlineSnapshot(`
        [
          "/components/schemas/A/xml/attribute@key XML "attribute" is deprecated; "nodeType" replaces it",
          "/components/schemas/A/xml/wrapped@key XML "wrapped" is deprecated; "nodeType" replaces it",
        ]
      `)
    expect(runNative(rule("spec-no-invalid-xml-combinations"), openapi("3.1.0", { components }))).toEqual([])
  })

  it("spec-discriminator-defaultMapping", () => {
    const doc = openapi("3.2.0", {
      components: {
        schemas: {
          Optional: { discriminator: { propertyName: "kind" }, properties: { kind: {} } },
          Required: { discriminator: { propertyName: "kind" }, required: ["kind"] },
          AllOf: { discriminator: { propertyName: "kind" }, allOf: [{ $ref: "#/components/schemas/Required" }] },
          OneOf: { discriminator: { propertyName: "kind" }, oneOf: [{ required: ["kind"] }, { required: ["other"] }] },
          AnyOf: { discriminator: { propertyName: "kind" }, anyOf: [{ $ref: "#/nowhere" }] },
          Cycle: { discriminator: { propertyName: "kind" }, allOf: [{ $ref: "#/components/schemas/Cycle" }] },
          Named: { discriminator: { propertyName: "kind", defaultMapping: "Required" } },
          Pointer: { discriminator: { propertyName: "kind", defaultMapping: "#/components/schemas/Required" } },
          Missing: { discriminator: { propertyName: "kind", defaultMapping: "Nope" } },
          Empty: { discriminator: { propertyName: "" } },
        },
      },
    })
    expect(runBoth(rule("spec-discriminator-defaultMapping"), doc)).toMatchInlineSnapshot(`
      {
        "native": [
          "/components/schemas/Optional/discriminator Discriminator property "kind" is optional and the discriminator has no "defaultMapping"",
          "/components/schemas/OneOf/discriminator Discriminator property "kind" is optional and the discriminator has no "defaultMapping"",
          "/components/schemas/Missing/discriminator/defaultMapping Discriminator default mapping "Nope" does not name a schema component",
        ],
        "redocly": [
          "/components/schemas/Optional/discriminator Discriminator with optional property 'kind' must include a defaultMapping field.",
          "/components/schemas/OneOf/discriminator Discriminator with optional property 'kind' must include a defaultMapping field.",
          "/components/schemas/Missing/discriminator/defaultMapping defaultMapping value 'Nope' does not point to an existing schema component.",
        ],
      }
    `)
  })

  it("spec-no-invalid-additionalOperations, also next to a path item `$ref`", () => {
    const doc = openapi("3.2.0", {
      paths: {
        "/a": { additionalOperations: { GET: {}, COPY: {}, get: {} } },
        "/b": { $ref: "#/components/pathItems/B", additionalOperations: { POST: {}, LINK: {} } },
      },
      components: { pathItems: { B: {} } },
    })
    expect(runBoth(rule("spec-no-invalid-additionalOperations"), doc)).toMatchInlineSnapshot(`
      {
        "native": [
          "/paths//a/additionalOperations/GET@key Operation "GET" is not allowed in "additionalOperations"; use "get"",
          "/paths//b/additionalOperations/POST@key Operation "POST" is not allowed in "additionalOperations"; use "post"",
        ],
        "redocly": [
          "/paths//a/additionalOperations/GET@key The \`GET\` operation must be defined in the \`get\` field, not in \`additionalOperations\`.",
          "/paths//b/additionalOperations/POST@key The \`POST\` operation must be defined in the \`post\` field, not in \`additionalOperations\`.",
        ],
      }
    `)
  })

  it("spec-no-invalid-encoding-combinations checks a shared media type once", () => {
    const media = { encoding: {}, prefixEncoding: [] }
    const item = { post: { requestBody: { content: { "multipart/mixed": media } } } }
    const doc = openapi("3.2.0", { paths: { "/a": item, "/b": { get: { callbacks: { c: { "{$x}": item } } } } } })
    expect(runNative(rule("spec-no-invalid-encoding-combinations"), doc)).toMatchInlineSnapshot(`
      [
        "/paths//a/post/requestBody/content/multipart/mixed/encoding@key "encoding" is not allowed together with "prefixEncoding" or "itemEncoding"",
      ]
    `)
  })

  it("spec-no-invalid-encoding-combinations", () => {
    const doc = openapi("3.2.0", {
      paths: {
        "/a": {
          post: {
            requestBody: {
              content: {
                "multipart/mixed": {
                  encoding: {},
                  prefixEncoding: [],
                  itemEncoding: { encoding: {}, itemEncoding: {} },
                },
                "a/b": { encoding: { x: {} } },
              },
            },
          },
        },
      },
    })
    expect(runNative(rule("spec-no-invalid-encoding-combinations"), doc)).toMatchInlineSnapshot(`
      [
        "/paths//a/post/requestBody/content/multipart/mixed/encoding@key "encoding" is not allowed together with "prefixEncoding" or "itemEncoding"",
        "/paths//a/post/requestBody/content/multipart/mixed/itemEncoding/encoding@key "encoding" is not allowed together with "prefixEncoding" or "itemEncoding"",
      ]
    `)
  })

  it("spec-no-invalid-tag-parents: Redocly seeds the visited names with the name's characters", () => {
    const doc = openapi("3.2.0", {
      tags: [
        { name: "a", parent: "b" },
        { name: "b", parent: "a" },
        { name: "ab", parent: "c" },
        { name: "c", parent: "a" },
        { name: "orphan", parent: "none" },
        { name: "root" },
      ],
    })
    expect(runBoth(rule("spec-no-invalid-tag-parents"), doc)).toMatchInlineSnapshot(`
      {
        "native": [
          "/tags/0/parent Tag "a" has a circular chain of parents",
          "/tags/1/parent Tag "b" has a circular chain of parents",
          "/tags/2/parent Tag "ab" has a circular chain of parents",
          "/tags/3/parent Tag "c" has a circular chain of parents",
          "/tags/4/parent Tag parent "none" is not defined in the root "tags"",
        ],
        "redocly": [
          "/tags/0/parent Circular reference detected in tag parent hierarchy for tag 'a'.",
          "/tags/1/parent Circular reference detected in tag parent hierarchy for tag 'b'.",
          "/tags/2/parent Circular reference detected in tag parent hierarchy for tag 'ab'.",
          "/tags/3/parent Circular reference detected in tag parent hierarchy for tag 'c'.",
          "/tags/4/parent Tag parent 'none' is not defined in the API description.",
        ],
      }
    `)
    expect(runNative(rule("spec-no-invalid-tag-parents"), openapi("3.2.0", { tags: [{ name: "x" }] }))).toEqual([])
  })

  it("spec-example-values", () => {
    const doc = openapi("3.2.0", {
      components: {
        examples: {
          A: { value: 1, externalValue: "x", dataValue: 2, serializedValue: "s" },
          B: { externalValue: "x", serializedValue: "s" },
          C: { value: 1 },
        },
      },
    })
    expect(runNative(rule("spec-example-values"), doc)).toMatchInlineSnapshot(`
      [
        "/components/examples/A/value@key Example has both "value" and "externalValue"",
        "/components/examples/A/value@key Example has both "value" and "dataValue"",
        "/components/examples/A/value@key Example has both "value" and "serializedValue"",
        "/components/examples/A/externalValue@key Example has both "externalValue" and "serializedValue"",
        "/components/examples/B/externalValue@key Example has both "externalValue" and "serializedValue"",
      ]
    `)
  })
})
