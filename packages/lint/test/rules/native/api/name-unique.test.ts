import { describe, expect, it } from "vite-plus/test"
import { openapi, runNative } from "../../native-api-support.ts"
import { API_RULES } from "../../../../src/rules/native/api/registry.ts"

const rule = (id: string) => {
  const found = API_RULES[id]
  if (found === undefined) throw new Error(id)
  return found
}

const SOURCE = "/api/openapi.yaml"
const ref = (path: (string | number)[], text: string) => ({ source: SOURCE, path, ref: text })

describe("component-name-unique", () => {
  // the bundle: `Pet` of the entry, `Pet` of pet.yaml hoisted as Pet-2, a parameter `P` in two files
  const entry = openapi("3.1.0", {
    components: {
      schemas: {
        Pet: { type: "object" },
        Other: { $ref: "./other.yaml" },
        Local: { $ref: "#/components/schemas/Pet" },
      },
      parameters: { P: { $ref: "./params.yaml#/P" } },
      responses: { R: { description: "r" } },
    },
  })
  const bundle = openapi("3.1.0", {
    paths: {
      "/a": {
        get: {
          parameters: [{ $ref: "#/components/parameters/P" }, { $ref: "#/components/parameters/P-2" }],
          responses: { "200": { $ref: "#/components/responses/R" } },
          requestBody: { content: { "a/b": { schema: { $ref: "#/components/schemas/Pet-2" } } } },
        },
      },
    },
    components: {
      schemas: {
        Pet: { type: "object" },
        "Pet-2": { title: "Pet Model" },
        Other: { title: "Other" },
        Local: { $ref: "#/components/schemas/Pet" },
      },
      parameters: { P: { name: "p", in: "query" }, "P-2": { name: "p", in: "header" } },
      responses: { R: { description: "r" } },
    },
  })
  const written = {
    "/components/schemas/Other": ref(["components", "schemas", "Other"], "./other.yaml"),
    "/components/parameters/P": ref(["components", "parameters", "P"], "./params.yaml#/P"),
    "/paths//a/get/parameters/1": ref(["paths", "/a", "get", "parameters", 1], "./shared/params.yaml#/P"),
    "/paths//a/get/requestBody/content/a~1b/schema": ref([], "../models/pet.yaml"),
    "/paths//a/get/requestBody/content/a/b/schema": ref(
      ["paths", "/a", "get", "requestBody", "content", "a/b", "schema"],
      "../models/Pet.yaml",
    ),
  }

  it("reports names defined at several places", () => {
    expect(runNative(rule("component-name-unique"), bundle, { written, source: SOURCE, entry, profile: "redocly" }))
      .toMatchInlineSnapshot(`
      [
        "/api/openapi.yaml#/components/schemas/Pet Component 'schemas/Pet' is not unique. It is also defined at:
      - /models/Pet.yaml",
        "/models/Pet.yaml# Component 'schemas/Pet' is not unique. It is also defined at:
      - /api/openapi.yaml#/components/schemas/Pet",
        "/api/params.yaml#/P Component 'parameters/P' is not unique. It is also defined at:
      - /api/openapi.yaml#/components/parameters/P
      - /api/shared/params.yaml#/P",
        "/api/openapi.yaml#/components/parameters/P Component 'parameters/P' is not unique. It is also defined at:
      - /api/params.yaml#/P
      - /api/shared/params.yaml#/P",
        "/api/shared/params.yaml#/P Component 'parameters/P' is not unique. It is also defined at:
      - /api/params.yaml#/P
      - /api/openapi.yaml#/components/parameters/P",
      ]
    `)
  })

  it("names schemas from other files by their title under `strategy: title`", () => {
    const options = { strategy: "title", parameters: "off" }
    expect(runNative(rule("component-name-unique"), bundle, { written, source: SOURCE, entry, options }))
      .toMatchInlineSnapshot(`
        [
          "/api/openapi.yaml#/components/schemas/Other Schema name "Other" is not unique; also defined at "/api/other.yaml"",
          "/api/other.yaml#/title Schema name "Other" is not unique; also defined at "/api/openapi.yaml#/components/schemas/Other"",
        ]
      `)
  })

  it("gives a type's results the severity its option names (forceSeverity), under both profiles", () => {
    const options = { strategy: "title", schemas: "warn", parameters: "hint", responses: "error", requestBodies: true }
    for (const profile of ["native", "redocly"] as const) {
      const lines = runNative(rule("component-name-unique"), bundle, {
        written,
        source: SOURCE,
        entry,
        options,
        profile,
      })
      expect(lines.filter((line) => line.endsWith(" !1")).length, profile).toBe(2)
      expect(lines.filter((line) => line.endsWith(" !3")).length, profile).toBe(3)
      expect(
        lines.filter((line) => !/ ![0-3]$/.test(line)),
        profile,
      ).toEqual([])
    }
    const doc = openapi("3.1.0", {
      paths: {
        "/a": { get: { requestBody: { content: { "a/b": { schema: { $ref: "#/components/schemas/Pet" } } } } } },
      },
      components: { schemas: { Pet: {} } },
    })
    const away = { "/components/schemas/Pet": { source: SOURCE, path: [], ref: "./pet.yaml" } }
    const titled = { written: away, source: SOURCE, options: { strategy: "title", schemas: "info" } }
    expect(runNative(rule("component-name-unique"), doc, titled)).toEqual([
      '/api/pet.yaml# Schema has no "title", which the "title" naming strategy needs !2',
    ])
  })

  it("names a schema by its title in PascalCase words under `strategy: title`", () => {
    const doc = openapi("3.1.0", {
      paths: { "/a": { get: { requestBody: { content: { json: { schema: { $ref: "#/components/schemas/X" } } } } } } },
      components: { schemas: { PetModel: { type: "object" }, X: { title: " pet model " } } },
    })
    const away = { "/paths//a/get/requestBody/content/json/schema": ref([], "./x.yaml") }
    expect(
      runNative(rule("component-name-unique"), doc, { written: away, source: SOURCE, options: { strategy: "title" } }),
    ).toMatchInlineSnapshot(`
        [
          "/api/openapi.yaml#/components/schemas/PetModel Schema name "PetModel" is not unique; also defined at "/api/x.yaml"",
          "/api/x.yaml#/title Schema name "PetModel" is not unique; also defined at "/api/openapi.yaml#/components/schemas/PetModel"",
        ]
      `)
  })

  it("leaves out the types an option turns off", () => {
    const options = { schemas: "off", parameters: "off", responses: "off", requestBodies: "off" }
    expect(runNative(rule("component-name-unique"), bundle, { written, source: SOURCE, entry, options })).toEqual([])
  })

  it("resolves a `$ref` written in a source-less entry against the root, a titled pointer at its `title`", () => {
    const doc = openapi("3.1.0", {
      paths: {
        "/a": { get: { requestBody: { content: { "a/b": { schema: { $ref: "#/components/schemas/Pet" } } } } } },
      },
      components: { schemas: { Pet: { title: "Pet" } } },
    })
    const sourceless = {
      "/paths//a/get/requestBody/content/a/b/schema": { source: null, path: [], ref: "models.yaml#/Pet" },
      "/components/schemas/Pet": { source: null, path: [], ref: "other.yaml#/Pet" },
    }
    expect(runNative(rule("component-name-unique"), doc, { written: sourceless, options: { strategy: "title" } }))
      .toMatchInlineSnapshot(`
        [
          "#/components/schemas/Pet Schema name "Pet" is not unique; also defined at "models.yaml#/Pet" and 1 other place",
          "models.yaml#/Pet/title Schema name "Pet" is not unique; also defined at "#/components/schemas/Pet" and 1 other place",
          "other.yaml#/Pet/title Schema name "Pet" is not unique; also defined at "#/components/schemas/Pet" and 1 other place",
        ]
      `)
  })

  it("names the first other place and counts the rest natively; untitled schemas under `strategy: title`", () => {
    const doc = openapi("3.1.0", {
      paths: {
        "/a": {
          get: {
            parameters: [
              { $ref: "#/components/parameters/X" },
              { $ref: "#/components/parameters/X-2" },
              { $ref: "#/components/parameters/X-3" },
              { $ref: "#/components/parameters/X-4" },
            ],
            requestBody: { content: { "a/b": { schema: { $ref: "#/components/schemas/U" } } } },
          },
        },
      },
      components: {
        schemas: { U: { type: "object" } },
        parameters: {
          X: { name: "x", in: "query" },
          "X-2": { name: "y", in: "query" },
          "X-3": { name: "z", in: "query" },
          "X-4": { name: "w", in: "query" },
        },
      },
    })
    const files = {
      "/paths//a/get/parameters/1": ref(["paths", "/a", "get", "parameters", 1], "./b.yaml#/X"),
      "/paths//a/get/parameters/2": ref(["paths", "/a", "get", "parameters", 2], "./c.yaml#/X"),
      "/paths//a/get/parameters/3": ref(["paths", "/a", "get", "parameters", 3], "./d.yaml#/X"),
      "/paths//a/get/requestBody/content/a/b/schema": ref([], "./u.yaml"),
    }
    const options = { strategy: "title" }
    expect(runNative(rule("component-name-unique"), doc, { written: files, source: SOURCE, options }))
      .toMatchInlineSnapshot(`
      [
        "/api/openapi.yaml#/components/parameters/X Parameter name "X" is not unique; also defined at "/api/b.yaml#/X" and 2 other places",
        "/api/b.yaml#/X Parameter name "X" is not unique; also defined at "/api/openapi.yaml#/components/parameters/X" and 2 other places",
        "/api/c.yaml#/X Parameter name "X" is not unique; also defined at "/api/openapi.yaml#/components/parameters/X" and 2 other places",
        "/api/d.yaml#/X Parameter name "X" is not unique; also defined at "/api/openapi.yaml#/components/parameters/X" and 2 other places",
        "/api/u.yaml# Schema has no "title", which the "title" naming strategy needs",
      ]
    `)
    expect(
      runNative(rule("component-name-unique"), doc, { written: files, source: SOURCE, options, profile: "redocly" }),
    ).toMatchInlineSnapshot(`
      [
        "/api/openapi.yaml#/components/parameters/X Component 'parameters/X' is not unique. It is also defined at:
      - /api/b.yaml#/X
      - /api/c.yaml#/X
      - /api/d.yaml#/X",
        "/api/b.yaml#/X Component 'parameters/X' is not unique. It is also defined at:
      - /api/openapi.yaml#/components/parameters/X
      - /api/c.yaml#/X
      - /api/d.yaml#/X",
        "/api/c.yaml#/X Component 'parameters/X' is not unique. It is also defined at:
      - /api/openapi.yaml#/components/parameters/X
      - /api/b.yaml#/X
      - /api/d.yaml#/X",
        "/api/d.yaml#/X Component 'parameters/X' is not unique. It is also defined at:
      - /api/openapi.yaml#/components/parameters/X
      - /api/b.yaml#/X
      - /api/c.yaml#/X",
        "/api/u.yaml# Schema must define a \`title\` when using \`strategy: title\`. Bundling fails without it.",
      ]
    `)
  })

  it("works without the `$ref` as written (a local bundle)", () => {
    expect(runNative(rule("component-name-unique"), bundle)).toMatchInlineSnapshot(`[]`)
  })
})
