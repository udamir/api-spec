import { describe, expect, it } from "vite-plus/test"
import { openapi, runBoth, runNative } from "../../native-api-support.ts"
import { API_RULES } from "../../../../src/rules/native/api/registry.ts"

const rule = (id: string) => {
  const found = API_RULES[id]
  if (found === undefined) throw new Error(id)
  return found
}

describe("no-unresolved-refs", () => {
  const unresolved = [
    { source: "/api/a.yaml", path: ["paths", "/a"], ref: "#/missing", message: "'#/missing' does not exist" },
    {
      source: "/api/a.yaml",
      path: ["info"],
      ref: "b.yaml",
      message: "ENOENT: no such file or directory, open '/api/b.yaml'",
    },
    { source: "/api/a.yaml", path: ["paths", "/a", "x-code", "source"], ref: "c.php", message: "not JSON" },
    { source: "/api/a.yaml", path: ["x-webhooks", "h"], ref: "d.yaml", message: "gone" },
    { source: "/api/a.yaml", path: ["paths", "/a", "get", "parameters", 0, "example"], ref: "e", message: "e" },
    { source: "/api/a.yaml", path: ["components", "x-policy"], ref: "p.yaml", message: "p" },
    { source: "/api/a.yaml", path: ["components", "examples", "x", "value"], ref: "f", message: "f" },
    { source: "/api/a.yaml", path: ["components", "examples", "y"], ref: "g.yaml", message: "g" },
    {
      source: "/api/a.yaml",
      path: ["components", "schemas", "S", "properties", "example"],
      ref: "h.yaml",
      message: "h",
    },
  ]
  const doc = openapi("3.0.3", {
    components: {
      schemas: {
        Pet: {
          discriminator: {
            propertyName: "kind",
            mapping: {
              cat: "Cat",
              dog: "#/components/schemas/Dog",
              fish: "#/components/schemas/Fish",
              bird: "./bird.yaml",
              own: "Pet",
            },
          },
        },
        Dog: {},
      },
    },
  })

  it("reports every unresolved site, Redocly's wording under its profile, and mapping values naming no schema", () => {
    expect(runBoth(rule("no-unresolved-refs"), doc, { unresolved })).toMatchInlineSnapshot(`
      {
        "native": [
          "/components/schemas/Pet/discriminator/mapping/cat Discriminator mapping value "Cat" does not name a schema component",
          "/components/schemas/Pet/discriminator/mapping/fish Reference "#/components/schemas/Fish" does not resolve",
          "/api/a.yaml#/paths//a Reference "#/missing" does not resolve",
          "/api/a.yaml#/info Reference "b.yaml" does not resolve",
          "/api/a.yaml#/paths//a/x-code/source Reference "c.php" does not resolve",
          "/api/a.yaml#/x-webhooks/h Reference "d.yaml" does not resolve",
          "/api/a.yaml#/paths//a/get/parameters/0/example Reference "e" does not resolve",
          "/api/a.yaml#/components/x-policy Reference "p.yaml" does not resolve",
          "/api/a.yaml#/components/examples/x/value Reference "f" does not resolve",
          "/api/a.yaml#/components/examples/y Reference "g.yaml" does not resolve",
          "/api/a.yaml#/components/schemas/S/properties/example Reference "h.yaml" does not resolve",
        ],
        "redocly": [
          "/components/schemas/Pet/discriminator/mapping/cat Discriminator mapping value 'Cat' does not point to an existing schema component.",
          "/components/schemas/Pet/discriminator/mapping/fish Can't resolve $ref",
          "/api/a.yaml#/paths//a Can't resolve $ref",
          "/api/a.yaml#/info Can't resolve $ref: ENOENT: no such file or directory '/api/b.yaml'",
          "/api/a.yaml#/x-webhooks/h Can't resolve $ref: gone",
          "/api/a.yaml#/components/x-policy Can't resolve $ref: p",
          "/api/a.yaml#/components/examples/y Can't resolve $ref: g",
          "/api/a.yaml#/components/schemas/S/properties/example Can't resolve $ref: h",
        ],
      }
    `)
  })

  it("runs without the engine's list of sites", () => {
    expect(runNative(rule("no-unresolved-refs"), openapi("3.1.0"))).toEqual([])
    expect(
      API_RULES["no-unresolved-refs"]?.create({ profile: "native", options: {}, facets: [null] }).families,
    ).toEqual(["openapi", "asyncapi", "arazzo"])
  })
})

describe("no-$ref-siblings", () => {
  const members = {
    paths: {
      "/a": { $ref: "#/components/pathItems/A", summary: "s" },
      "/gone": { $ref: "#/nowhere", summary: "s" },
      "/cb": { post: { callbacks: { cb: { "{$x}": { $ref: "#/nowhere", description: "d" } } } } },
      "/schema": {
        get: {
          responses: {
            "200": { description: "x", content: { "a/b": { schema: { $ref: "#/components/schemas/T" } } } },
          },
        },
      },
      "/b": {
        get: {
          parameters: [{ $ref: "#/components/parameters/P", description: "d", name: "n" }],
          responses: { "200": { $ref: "#/nowhere", description: "d" } },
          "x-ext": { $ref: "#/components/x", note: "n" },
        },
      },
    },
    components: {
      pathItems: { A: {} },
      parameters: { P: { name: "p", in: "query" } },
      schemas: {
        S: { properties: { $ref: "#/components/schemas/T", description: "d", extra: {} } },
        T: { $ref: "#/components/schemas/S", description: "d", type: "object" },
      },
    },
  }

  it("reports members next to a Reference Object's `$ref` (OpenAPI 3.0)", () => {
    expect(runBoth(rule("no-$ref-siblings"), openapi("3.0.3", members))).toMatchSnapshot()
  })

  it("allows summary and description, and schema keywords, in OpenAPI 3.1", () => {
    expect(runNative(rule("no-$ref-siblings"), openapi("3.1.0", members))).toMatchSnapshot()
  })

  it("reports members next to a map `$ref` merged by bundling (the `$ref` as written)", () => {
    const entry = openapi("3.1.0", {
      components: { schemas: { S: { properties: { $ref: "./props.yaml", name: {}, description: "d" } } } },
    })
    const bundled = openapi("3.1.0", { components: { schemas: { S: { properties: { a: {}, name: {} } } } } })
    const written = {
      "/components/schemas/S/properties": {
        source: "/api/a.yaml",
        path: ["components", "schemas", "S", "properties"],
        ref: "./props.yaml",
      },
    }
    expect(runNative(rule("no-$ref-siblings"), bundled, { written, source: "/api/a.yaml", entry }))
      .toMatchInlineSnapshot(`
        [
          "/api/a.yaml#/components/schemas/S/properties/name@key "name" next to "$ref" is not allowed",
        ]
      `)
    expect(runNative(rule("no-$ref-siblings"), bundled, { written, source: "/api/b.yaml", entry })).toEqual([])
  })

  it("lints AsyncAPI", () => {
    const doc = {
      asyncapi: "2.6.0",
      info: { title: "t", version: "1" },
      channels: { a: { publish: { message: { $ref: "#/components/messages/M", name: "n" } } } },
      components: { messages: { M: {} } },
    }
    expect(runNative(rule("no-$ref-siblings"), doc)).toMatchInlineSnapshot(`
      [
        "/channels/a/publish/message/name@key "name" next to "$ref" is not allowed",
      ]
    `)
  })
})

describe("spec-strict-refs", () => {
  const doc = openapi("3.0.3", {
    info: { $ref: "#/components/x-info" },
    paths: {
      "/a": {
        get: {
          responses: { "200": { $ref: "#/components/responses/R" } },
          "x-one": { $ref: "#/components/x-ext" },
          "x-two": { $ref: "#/components/x-ext" },
          "x-three": { $ref: "#/nowhere" },
        },
      },
    },
    components: {
      responses: { R: { description: "r", content: { $ref: "#/components/x-content" } } },
      "x-info": { title: "t", version: "1" },
      "x-ext": {},
      "x-content": {},
    },
  })

  it("reports `$ref` where no Reference Object is allowed, each target once", () => {
    expect(runBoth(rule("spec-strict-refs"), doc)).toMatchInlineSnapshot(`
      {
        "native": [
          "/info/$ref@key "$ref" is not allowed in this position",
          "/paths//a/get/x-one/$ref@key "$ref" is not allowed in this position",
          "/components/responses/R/content/$ref@key "$ref" is not allowed in this position",
        ],
        "redocly": [
          "/info/$ref@key Field $ref is not expected here.",
          "/paths//a/get/x-one/$ref@key Field $ref is not expected here.",
          "/components/responses/R/content/$ref@key Field $ref is not expected here.",
        ],
      }
    `)
  })

  it("reports a `$ref` written where bundling inlined its target", () => {
    const written = {
      "/info": { source: "/api/a.yaml", path: ["info"], ref: "./info.yaml" },
      "/paths//a/get/responses/200": {
        source: "/api/a.yaml",
        path: ["paths", "/a", "get", "responses", "200"],
        ref: "./r.yaml",
      },
    }
    const bundled = openapi("3.1.0", { paths: { "/a": { get: { responses: { "200": { description: "r" } } } } } })
    expect(runNative(rule("spec-strict-refs"), bundled, { written })).toMatchInlineSnapshot(`
      [
        "/api/a.yaml#/info/$ref@key "$ref" is not allowed in this position",
      ]
    `)
  })

  it("leaves schema keywords next to a 3.1 `$ref` alone", () => {
    const doc31 = openapi("3.1.0", {
      components: { schemas: { A: { $ref: "#/components/schemas/B", properties: { a: {} } }, B: {} } },
    })
    expect(runNative(rule("spec-strict-refs"), doc31)).toEqual([])
    expect(runNative(rule("no-$ref-siblings"), doc31)).toEqual([])
  })

  it("reports a map `$ref` merged by bundling where it is written", () => {
    const bundled = openapi("3.1.0", { components: { schemas: { S: { properties: { a: {} } } } } })
    const written = {
      "/components/schemas/S/properties": {
        source: "/api/a.yaml",
        path: ["components", "schemas", "S", "properties"],
        ref: "./p.yaml",
      },
    }
    expect(runNative(rule("spec-strict-refs"), bundled, { written })).toEqual([
      '/api/a.yaml#/components/schemas/S/properties/$ref@key "$ref" is not allowed in this position',
    ])
  })

  it("allows a media type `$ref` in OpenAPI 3.2", () => {
    const doc32 = openapi("3.2.0", {
      paths: {
        "/a": {
          get: {
            responses: { "200": { description: "x", content: { "a/b": { $ref: "#/components/mediaTypes/M" } } } },
          },
        },
      },
      components: { mediaTypes: { M: {} } },
    })
    expect(runNative(rule("spec-strict-refs"), doc32)).toEqual([])
  })
})
