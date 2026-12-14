// The oasExample kernel against spectral-rulesets 1.23.1 on small OpenAPI 2.0, 3.0 and 3.1 documents, standalone (no
// lint engine): every media and schema object checked as the rules check it, in place (resolved rule, document schema)
// and through Spectral's copies (unresolved rule, no formats, a schema that is not a document node).

import { createRequire } from "node:module"
import { describe, expect, it } from "vite-plus/test"
import { isObject, type Segment } from "../../src/base.ts"
import { extractDraftVersion } from "../../src/dialect.ts"
import { SchemaValidator } from "../../src/standalone.ts"
import type { DialectName, SchemaResult } from "../../src/types.ts"
import { getPath } from "../../src/examples/json.ts"
import { oasExampleResults } from "../../src/examples/spectral-example.ts"
import type { ExampleOptions } from "../../src/examples/spectral-items.ts"
import type { SpectralHost, SpectralPlan } from "../../src/examples/spectral-schema.ts"

const require = createRequire(import.meta.url)
const { Resolver } = require("@stoplight/json-ref-resolver")
const spectralFormats = require("@stoplight/spectral-formats")
const oracle = require("@stoplight/spectral-rulesets/dist/oas/functions/oasExample").default

const resolve = async (raw: unknown): Promise<unknown> => (await new Resolver().resolve(structuredClone(raw))).result

const OAS30 = {
  openapi: "3.0.3",
  paths: {
    "/pets": {
      post: {
        requestBody: {
          content: {
            "application/json": { schema: { $ref: "#/components/schemas/Pet" }, example: { name: "x" } },
            "text/plain": {
              schema: { type: "string" },
              examples: { a: { value: 1 }, b: { externalValue: "x" }, c: "no", d: { summary: "s" } },
            },
          },
        },
        responses: {
          200: {
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/Pet" },
                examples: { ok: { value: { id: 1, name: "a" } }, bad: { value: { id: "1" } } },
              },
            },
          },
        },
        parameters: [{ name: "q", in: "query", schema: { type: "integer", nullable: true }, example: "x" }],
      },
    },
  },
  components: {
    schemas: {
      Pet: {
        type: "object",
        required: ["id", "name", "secret"],
        properties: {
          id: { type: "integer", readOnly: true },
          name: { type: "string", nullable: true },
          secret: { type: "string", writeOnly: true },
          tags: { type: "array", items: { type: "string" }, example: [1] },
          not: { not: { required: ["id"], properties: { id: { readOnly: true } } } },
        },
        example: { id: 1, name: null, secret: "s" },
      },
      Node: {
        type: "object",
        properties: { children: { type: "array", items: { $ref: "#/components/schemas/Node" } } },
        example: { children: [{ children: 1 }] },
        default: { children: "x" },
      },
      Ref: { $ref: "#/components/schemas/Pet", example: { name: 1 } },
      Bad: { type: "object", minimum: "x", example: 1 },
      Id: { type: "object", properties: { a: { type: "string" } }, example: { id: "a", a: 1 } },
    },
    requestBodies: {
      Body: { content: { "application/json": { schema: { $ref: "#/components/schemas/Pet" }, example: {} } } },
    },
    responses: {
      Resp: { content: { "application/json": { schema: { $ref: "#/components/schemas/Pet" }, example: {} } } },
    },
  },
}

const OAS2 = {
  swagger: "2.0",
  paths: {
    "/a": {
      get: {
        responses: {
          200: {
            schema: { $ref: "#/definitions/Thing" },
            examples: { "application/json": { id: "x" }, "text/plain": 1 },
          },
          default: { schema: { type: "string" }, examples: [1] },
        },
        parameters: [{ name: "p", in: "query", type: "integer", "x-example": "a", default: 1 }],
      },
    },
  },
  definitions: {
    Thing: {
      type: "object",
      required: ["id"],
      properties: {
        id: { type: "integer", "x-nullable": true },
        flag: { type: "boolean", required: true, example: 1 },
      },
      example: { id: null },
    },
    Loose: { type: "object", required: true, example: 1, "x-example": "a" },
  },
}

const OAS31 = {
  openapi: "3.1.0",
  jsonSchemaDialect: "http://json-schema.org/draft-07/schema#",
  paths: {},
  components: {
    schemas: {
      A: { type: ["string", "null"], examples: ["a"], example: 1, default: null },
      B: {
        $schema: "https://json-schema.org/draft/2020-12/schema",
        type: "object",
        unevaluatedProperties: false,
        example: { a: 1 },
      },
    },
  },
}

const media = (schema: unknown): object => ({ schema, example: 1 })

/** Schemas whose `$schema` the dialect's Ajv does not know: only the first compile of the copy reports it. */
const OAS31_DRAFT4 = {
  openapi: "3.1.0",
  jsonSchemaDialect: "http://json-schema.org/draft-04/schema#",
  paths: {
    "/a": {
      parameters: [
        {
          in: "query",
          name: "a",
          schema: {
            $schema: "https://json-schema.org/draft/2020-12/schema#",
            type: "number",
            exclusiveMaximum: 20,
            default: 12,
            example: 14,
          },
        },
        { in: "query", name: "b", schema: { $schema: "https://example.com/x", type: "number", default: 1 } },
        {
          in: "query",
          name: "c",
          schema: { $schema: "https://example.com/y", type: "number", example: "x", default: 1 },
        },
      ],
    },
  },
}

/** A call's context as the test writes it. */
export interface CaseContext {
  readonly data?: unknown
  readonly resolved?: unknown
  readonly path?: Segment[]
  readonly formats?: readonly string[] | null
  readonly rule?: { readonly resolved: boolean }
}

const DIALECTS: ReadonlySet<string> = new Set(["draft4", "draft6", "draft7", "draft2019-09", "draft2020-12"])

/** oasSchema's plan for Spectral's format names (planOf in the linter). */
export const planOf = (formats: readonly string[] | null | undefined, data: unknown): SpectralPlan => {
  if (formats === null || formats === undefined) return { dialect: "auto", nullable: false, oas2: false }
  if (formats.includes("oas3_2") || formats.includes("oas3_1")) {
    const uri = isObject(data) ? data["jsonSchemaDialect"] : undefined
    const name = typeof uri === "string" ? extractDraftVersion(uri) : null
    const dialect = (name !== null && DIALECTS.has(name) ? name : "draft2020-12") as DialectName
    return { dialect, nullable: false, oas2: false }
  }
  if (formats.includes("oas3_0")) return { dialect: "draft4", nullable: true, oas2: false }
  return { dialect: "draft4", nullable: formats.includes("oas2"), oas2: formats.includes("oas2") }
}

const normalize = (results: readonly SchemaResult[] | undefined): string =>
  JSON.stringify((results ?? []).map((r) => ({ message: r.message, path: r.path.map(String) })))

const outcome = async (call: () => unknown): Promise<string> => {
  try {
    return normalize((await call()) as SchemaResult[] | undefined)
  } catch {
    return "throws"
  }
}

/** Spectral's and the kernel's outcome of one call (a fresh inventory each). */
const compare = async (
  target: unknown,
  options: unknown,
  spec: CaseContext,
): Promise<{ readonly expected: string; readonly actual: string }> => {
  const formats = spec.formats === null ? null : new Set((spec.formats ?? []).map((name) => spectralFormats[name]))
  const resolved = spec.resolved === undefined ? spec.data : spec.resolved
  const document = { data: spec.data, formats }
  const context = {
    document,
    documentInventory: { document, formats, resolved, unresolved: spec.data },
    rule: spec.rule ?? { resolved: true },
    path: spec.path ?? [],
  }
  const expected = await outcome(() => oracle(target, options, context))
  const host: SpectralHost = {
    validator: new SchemaValidator(),
    resolved: (spec.rule ?? { resolved: true }).resolved,
    invalidOptions: (fn) => new TypeError(fn),
  }
  const actual = await outcome(() =>
    isObject(target)
      ? oasExampleResults({
          target,
          options: options as ExampleOptions,
          path: spec.path ?? [],
          plan: planOf(spec.formats, spec.data),
          raw: spec.data,
          resolved,
          oas2: spec.formats?.includes("oas2") === true,
          resolvedRule: host.resolved,
          host,
        })
      : undefined,
  )
  return { expected, actual }
}

const SCHEMA_HINTS = ["enum", "type", "format", "$ref", "properties", "items"]

interface Site {
  readonly path: Segment[]
  readonly options: { readonly schemaField: string; readonly oasVersion: 2 | 3; readonly type: "media" | "schema" }
}

/** The objects the example rules match (approximately their givens), with the rule's options. */
const sites = (resolved: unknown, version: 2 | 3): Site[] => {
  const out: Site[] = []
  const visit = (value: unknown, path: Segment[]): void => {
    if (!isObject(value) && !Array.isArray(value)) return
    if (isObject(value)) {
      if (value["schema"] !== undefined && (value["example"] !== undefined || value["examples"] !== undefined))
        out.push({ path, options: { schemaField: "schema", oasVersion: version, type: "media" } })
      if (
        path.at(-1) !== "properties" &&
        (value["example"] !== undefined || value["x-example"] !== undefined || value["default"] !== undefined) &&
        SCHEMA_HINTS.some((key) => key in value)
      )
        out.push({ path, options: { schemaField: "$", oasVersion: version, type: "schema" } })
    }
    for (const [key, child] of Object.entries(value)) visit(child, [...path, Array.isArray(value) ? Number(key) : key])
  }
  visit(resolved, [])
  return out
}

const differential = async (raw: object, formats: readonly string[], version: 2 | 3): Promise<number> => {
  const resolved = await resolve(raw)
  let checks = 0
  for (const site of sites(resolved, version)) {
    const target = getPath(resolved, site.path)
    for (const rule of [{ resolved: true }, { resolved: false }])
      for (const context of [{ formats }, { formats: null }] as const) {
        const spec: CaseContext = { ...context, data: raw, resolved, path: site.path, rule }
        const { expected, actual } = await compare(target, site.options, spec)
        expect({ path: site.path, rule, formats: context.formats, actual }).toEqual({
          path: site.path,
          rule,
          formats: context.formats,
          actual: expected,
        })
        checks++
      }
  }
  return checks
}

describe("oasExample kernel", () => {
  it("gives Spectral's results on OpenAPI 3.0", async () => {
    expect(await differential(OAS30, ["oas3", "oas3_0"], 3)).toBeGreaterThan(40)
  })

  it("gives Spectral's results on OpenAPI 2.0", async () => {
    expect(await differential(OAS2, ["oas2"], 2)).toBeGreaterThan(10)
  })

  it("gives Spectral's results on OpenAPI 3.1 and 3.2", async () => {
    expect(await differential(OAS31, ["oas3", "oas3_1"], 3)).toBeGreaterThan(4)
    const { jsonSchemaDialect: _dialect, ...plain } = OAS31
    expect(await differential({ ...plain, openapi: "3.2.0" }, ["oas3", "oas3_2"], 3)).toBeGreaterThan(4)
    expect(
      await differential({ ...OAS31, jsonSchemaDialect: "https://example.com/dialect" }, ["oas3", "oas3_1"], 3),
    ).toBeGreaterThan(4)
    expect(await differential(OAS31_DRAFT4, ["oas3", "oas3_1"], 3)).toBeGreaterThan(4)
  })

  it("validates schemas that are not nodes of the document", async () => {
    const cases: [unknown, unknown, CaseContext][] = [
      [
        { schema: { type: "string" }, example: 1 },
        { schemaField: "schema", oasVersion: 3, type: "media" },
        { path: ["x"], formats: ["oas3", "oas3_0"] },
      ],
      [
        { schema: { type: "string" }, example: 1 },
        { schemaField: "schema", oasVersion: 3, type: "media" },
        { path: ["x"], formats: ["oas3"] },
      ],
      [
        { type: "string", example: 1, required: true },
        { schemaField: "$", oasVersion: 2, type: "schema" },
        { formats: ["oas2"] },
      ],
      [
        { schema: "string", example: 1 },
        { schemaField: "schema", oasVersion: 2, type: "media" },
        { formats: ["oas2"] },
      ],
      [{ schema: [], example: 1 }, { schemaField: "schema", oasVersion: 3, type: "media" }, { formats: ["oas3"] }],
      [{ schema: [], examples: 1 }, { schemaField: "schema", oasVersion: 3, type: "media" }, { formats: ["oas3"] }],
      [{ example: 1 }, { schemaField: "schema", oasVersion: 3, type: "media" }, { formats: ["oas3"] }],
      [{ type: "string", example: 1 }, { oasVersion: 3, type: "schema" }, { formats: ["oas3"] }],
      [{ type: "string", example: 1 }, { schemaField: "$", type: "schema" }, { formats: ["oas3"] }],
      [
        { type: "string", example: 1 },
        { schemaField: "$", oasVersion: 3, type: "media" },
        { formats: ["oas3"], data: {}, resolved: {}, path: ["a"] },
      ],
      [{ type: "string", example: 1 }, { schemaField: "$", oasVersion: 3 }, { formats: ["oas3"] }],
      [{ type: "string" }, { schemaField: "$", oasVersion: 3, type: "schema" }, { formats: ["oas3"] }],
    ]
    for (const [target, options, spec] of cases) {
      const { expected, actual } = await compare(target, options, spec)
      expect([target, options, actual]).toEqual([target, options, expected])
    }
  })

  it("validates through a copy when the schema cannot be found in the raw document", async () => {
    const resolvedMedia = media({ type: "string" })
    const raws: unknown[] = [
      { a: media({ $ref: "other.yaml#/x" }) },
      { a: media({ $ref: "#x" }) },
      { a: media({ $ref: "#/missing" }) },
      { a: media({ $ref: "#/b" }), b: { $ref: "#/a/schema" } },
      { a: media(5) },
      { a: 1 },
      [],
    ]
    const options = { schemaField: "schema", oasVersion: 3, type: "media" }
    for (const data of raws) {
      const spec: CaseContext = { data, resolved: { a: resolvedMedia }, path: ["a"], formats: ["oas3", "oas3_0"] }
      const { expected, actual } = await compare(resolvedMedia, options, spec)
      expect([data, actual]).toEqual([data, expected])
    }
    const cut = { a: media({ $ref: "#/a/schema" }) }
    const { expected, actual } = await compare(cut.a, options, {
      data: cut,
      resolved: cut,
      path: ["a"],
      formats: ["oas3"],
    })
    expect(actual).toBe(expected)
  })

  it("validates through a copy when the validator reads the schema's pointer as another node or none", async () => {
    const raw = {
      openapi: "3.0.3",
      components: {
        schemas: {
          "S%41": { type: "string", example: 1 },
          SA: { type: "integer" },
          "T%25": { type: "string", example: 2 },
        },
      },
    }
    expect(await differential(raw, ["oas3", "oas3_0"], 3)).toBeGreaterThan(3)
  })
})
