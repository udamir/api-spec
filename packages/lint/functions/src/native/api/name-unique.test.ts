import { describe, expect, it } from "vite-plus/test"
import { openapi, runNative } from "../../../test/native-api-support.ts"
import { API_RULES } from "./registry.ts"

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
        "/api/openapi.yaml#/components/schemas/Other Component 'schemas/Other' is not unique. It is also defined at:
      - /api/other.yaml",
        "/api/other.yaml#/title Component 'schemas/Other' is not unique. It is also defined at:
      - /api/openapi.yaml#/components/schemas/Other",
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
        "#/components/schemas/Pet Component 'schemas/Pet' is not unique. It is also defined at:
      - models.yaml#/Pet
      - other.yaml#/Pet",
        "models.yaml#/Pet/title Component 'schemas/Pet' is not unique. It is also defined at:
      - #/components/schemas/Pet
      - other.yaml#/Pet",
        "other.yaml#/Pet/title Component 'schemas/Pet' is not unique. It is also defined at:
      - #/components/schemas/Pet
      - models.yaml#/Pet",
      ]
    `)
  })

  it("works without the `$ref` as written (a local bundle)", () => {
    expect(runNative(rule("component-name-unique"), bundle)).toMatchInlineSnapshot(`[]`)
  })
})
