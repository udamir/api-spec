// DocumentValidator, differential against Spectral's `oasExample` function (spectral-rulesets 1.23.1) on the
// document resolved by Spectral's resolver (json-ref-resolver): the schema at a pointer of the raw document must give
// the results oasExample gives for the resolved, prepared copy (request/response `required` relaxing, OpenAPI 2.0
// `x-nullable` and boolean `required`, oasSchema's `,null` messages, cut and broken references, meta-schema
// validation by the draft4 or 2020-12 instance).

import { createRequire } from "node:module"
import { beforeAll, describe, expect, it } from "vite-plus/test"
import { escapePointerToken, type Segment } from "../../src/core/base.ts"
import { DocumentValidator } from "../../src/document/validator.ts"
import type { SchemaResult, Scope } from "../../src/core/types.ts"
import type { DocumentValidatorOptions } from "../../src/document/validator.ts"

const require = createRequire(import.meta.url)

type Json = Record<string, unknown>
type Version = "2.0" | "3.0" | "3.1"
type OasExample = (target: unknown, options: Json, context: Json) => SchemaResult[] | undefined

const { Resolver } = require("@stoplight/json-ref-resolver") as {
  Resolver: new () => { resolve(value: unknown): Promise<{ result: unknown }> }
}
const formats = require("@stoplight/spectral-formats") as Record<string, unknown>
const oasExample = (require("@stoplight/spectral-rulesets/dist/oas/functions/oasExample") as { default: OasExample })
  .default
const spectralSchema = (require("@stoplight/spectral-functions") as { schema: OasExample }).schema

interface AjvFunction {
  (value: unknown): boolean
  errors?: Record<string, unknown>[] | null
}
type AjvClass = new (options: Record<string, unknown>) => { compile(schema: unknown): AjvFunction }

/** One example check: the media object's schema (raw), its example and the request/response context. */
interface Check {
  readonly schema: unknown
  readonly value: unknown
  readonly scope: Scope
}

const MEDIA = "application/json"

/** Where check `i` lives: the media object, the example and the schema. */
const sites = (version: Version, i: number, scope: Scope): { media: Segment[]; example: Segment[] } => {
  const path = `/c${i}`
  if (version === "2.0") {
    const media: Segment[] =
      scope === "response" ? ["paths", path, "get", "responses", "200"] : ["paths", path, "get", "parameters", 0]
    return { media, example: [...media, "examples", MEDIA] }
  }
  const media: Segment[] =
    scope === "request"
      ? ["paths", path, "post", "requestBody", "content", MEDIA]
      : scope === "response"
        ? ["paths", path, "get", "responses", "200", "content", MEDIA]
        : ["paths", path, "get", "parameters", 0]
  return { media, example: [...media, "example"] }
}

const setIn = (root: Json, path: readonly Segment[], value: unknown): void => {
  let node: Record<string | number, unknown> = root
  path.forEach((segment, i) => {
    if (i === path.length - 1) node[segment] = value
    else {
      const next = typeof path[i + 1] === "number" ? [] : {}
      node[segment] ??= next
      node = node[segment] as Record<string | number, unknown>
    }
  })
}

const mediaObject = (version: Version, check: Check): Json => {
  if (version === "2.0") {
    const base = check.scope === "response" ? { description: "" } : { name: "b", in: "body" }
    return { ...base, schema: check.schema, examples: { [MEDIA]: check.value } }
  }
  return check.scope === null
    ? { name: "p", in: "query", schema: check.schema, example: check.value }
    : { schema: check.schema, example: check.value }
}

/** An OpenAPI document with the given reusable schemas and one media object per check. */
const buildDocument = (version: Version, schemas: Json, checks: readonly Check[]): Json => {
  const doc: Json =
    version === "2.0"
      ? { swagger: "2.0", info: { title: "t", version: "1" }, definitions: schemas, paths: {} }
      : { openapi: version === "3.0" ? "3.0.3" : "3.1.0", info: { title: "t", version: "1" }, components: { schemas } }
  checks.forEach((check, i) => setIn(doc, sites(version, i, check.scope).media, mediaObject(version, check)))
  return doc
}

const formatSet = (version: Version): Set<unknown> =>
  version === "2.0"
    ? new Set([formats["oas2"]])
    : new Set([formats["oas3"], version === "3.1" ? formats["oas3_1"] : formats["oas3_0"]])

const getIn = (root: unknown, path: readonly Segment[]): unknown =>
  path.reduce<unknown>((value, segment) => (value as Record<string | number, unknown>)[segment], root)

const pointerOf = (path: readonly Segment[]): string => path.map((s) => `/${escapePointerToken(String(s))}`).join("")

const validatorOptions = (version: Version): DocumentValidatorOptions =>
  version === "2.0"
    ? { dialect: "draft4", oas2: true, nullableMessage: true }
    : version === "3.0"
      ? { dialect: "draft4", nullableMessage: true }
      : { dialect: "draft2020-12" }

const normalize = (results: readonly SchemaResult[] | undefined): unknown =>
  (results ?? []).map((r) => ({ message: r.message, path: r.path.map(String) }))

interface Prepared {
  readonly raw: Json
  readonly resolved: unknown
  readonly validator: DocumentValidator
}

const prepare = async (version: Version, schemas: Json, checks: readonly Check[]): Promise<Prepared> => {
  const raw = buildDocument(version, schemas, checks)
  const { result } = await new Resolver().resolve(structuredClone(raw))
  return { raw, resolved: result, validator: new DocumentValidator(raw, validatorOptions(version)) }
}

/** oasExample's results for check `i` and the validator's, on the media object's schema pointer. */
const compare = (version: Version, doc: Prepared, i: number, check: Check): [unknown, unknown] => {
  const { media, example } = sites(version, i, check.scope)
  const context = {
    document: { formats: formatSet(version), data: doc.resolved },
    documentInventory: {},
    rule: { resolved: true },
    path: media,
  }
  const options = { oasVersion: version === "2.0" ? 2 : 3, schemaField: "schema", type: "media" }
  const expected = oasExample(getIn(doc.resolved, media), options, context)
  const node = doc.validator.nodeAt(pointerOf([...media, "schema"]))
  if (node === undefined) throw new Error(`no schema at check ${i}`)
  const actual = doc.validator.results(node, check.value, example, { scope: check.scope })
  return [normalize(expected), normalize(actual)]
}

const ref = (version: Version, name: string): Json => ({
  $ref: version === "2.0" ? `#/definitions/${name}` : `#/components/schemas/${name}`,
})

/** Reusable schemas shared by the OpenAPI 2.0 and 3.0 documents. */
const schemasFor = (version: Version): Json => ({
  Pet: {
    type: "object",
    required: ["id", "name", "secret"],
    properties: {
      id: { type: "integer", readOnly: true },
      name: { type: "string", ...(version === "2.0" ? { "x-nullable": true } : { nullable: true }) },
      secret: { type: "string", ...(version === "2.0" ? {} : { writeOnly: true }) },
      tag: ref(version, "Tag"),
      guard: { not: { required: ["id"], properties: { id: { readOnly: true } } } },
    },
  },
  Tag: { type: "string", enum: ["a", "b"] },
  Chain: ref(version, "Tag"),
  Node: { type: "object", properties: { value: { type: "integer" }, next: ref(version, "Node") } },
  Broken: { type: "object", properties: { a: ref(version, "Missing") } },
  Invalid: { type: "strin" },
  HoldsInvalid: { type: "object", properties: { a: ref(version, "Invalid") } },
  ExampleRef: { type: "object", example: ref(version, "Invalid") },
  Pattern: { type: "string", pattern: "(" },
  NotString: { $schema: 5, type: "string" },
  Nullable: { type: "integer", ...(version === "2.0" ? { "x-nullable": true } : { nullable: true }) },
  BoolRequired: { type: "object", required: true, properties: { a: { type: "string" } } },
  Items: { type: "array", items: { type: ["string", "null"] }, maxItems: 2 },
})

const checksFor = (version: Version): Check[] => {
  const r = (name: string): Json => ref(version, name)
  const scopes: readonly Scope[] = version === "2.0" ? [null, "response"] : [null, "request", "response"]
  const values: readonly (readonly [Json, unknown])[] = [
    [r("Pet"), { name: "x" }],
    [r("Pet"), { id: 1, name: null, secret: "s" }],
    [r("Pet"), { id: "1", name: 2, secret: "s", tag: "c", guard: {} }],
    [r("Pet"), { name: "x", secret: "s", guard: { id: 1 } }],
    [r("Pet"), "not an object"],
    [r("Chain"), "c"],
    [r("Node"), { value: "x", next: { value: 1 } }],
    [r("Broken"), { a: 1 }],
    [r("Invalid"), 1],
    [r("HoldsInvalid"), { a: 1 }],
    [r("ExampleRef"), 1],
    [r("Pattern"), "x"],
    [r("NotString"), 1],
    [r("Nullable"), null],
    [r("Nullable"), "x"],
    [r("BoolRequired"), { a: 1 }],
    [r("Items"), ["a", null, 1]],
    [{ type: "object", properties: { inline: { type: "boolean", readOnly: true } }, required: ["inline"] }, {}],
    [{ type: "object", properties: { only: { type: "boolean", writeOnly: true } }, required: ["only"] }, {}],
  ]
  return scopes.flatMap((scope) => values.map(([schema, value]) => ({ schema, value, scope })))
}

for (const version of ["2.0", "3.0"] as const) {
  describe(`OpenAPI ${version} examples (draft4 instance)`, () => {
    const checks = checksFor(version)
    let doc: Prepared
    beforeAll(async () => {
      doc = await prepare(version, schemasFor(version), checks)
    })

    it("gives oasExample's results for every example", () => {
      checks.forEach((check, i) => {
        const [expected, actual] = compare(version, doc, i, check)
        expect([i, check.scope, check.value, actual]).toEqual([i, check.scope, check.value, expected])
      })
    })

    it("gives the same results again (memoized verdicts and slow-path messages)", () => {
      checks.forEach((check, i) => {
        const [expected, actual] = compare(version, doc, i, check)
        expect(actual).toEqual(expected)
      })
    })
  })
}

const ref31 = (name: string): Json => ({ $ref: `#/components/schemas/${name}` })

describe("OpenAPI 3.1 examples (draft2020-12 instance)", () => {
  const schemas: Json = {
    Any: true,
    Never: false,
    Obj: {
      type: "object",
      required: ["a", "ro"],
      properties: { a: { $ref: "#/components/schemas/Any" }, ro: { readOnly: true } },
    },
    Invalid: { type: "object", properties: { a: { minLength: -1 } } },
    UsesNever: { properties: { a: { $ref: "#/components/schemas/Never" } } },
    Uneval: {
      type: "object",
      required: ["ro"],
      properties: { a: { type: "integer" }, ro: { readOnly: true } },
      anyOf: [{ properties: { b: { type: "string" } } }, { required: ["c"] }],
      unevaluatedProperties: false,
    },
    Node: { type: "object", properties: { next: { $ref: "#/components/schemas/Node" } }, unevaluatedProperties: false },
  }
  const checks: Check[] = ([null, "request", "response"] as const).flatMap((scope) => [
    { schema: ref31("Obj"), value: { a: 1 }, scope },
    { schema: ref31("Obj"), value: 5, scope },
    { schema: ref31("Invalid"), value: {}, scope },
    { schema: ref31("UsesNever"), value: { a: 1 }, scope },
    { schema: ref31("Uneval"), value: { a: 1, z: 2 }, scope },
    { schema: ref31("Uneval"), value: { a: 1, ro: 1, b: "x" }, scope },
    { schema: ref31("Uneval"), value: { a: "x", ro: 1, c: 1, d: 1 }, scope },
    { schema: ref31("Node"), value: { next: { next: {} }, other: 1 }, scope },
    { schema: { type: "array", prefixItems: [{ type: "string" }], items: false }, value: ["a", 1], scope },
  ])
  let doc: Prepared
  beforeAll(async () => {
    doc = await prepare("3.1", schemas, checks)
  })

  it("gives oasExample's results for every example (run-time evaluation replayed), twice", () => {
    for (let round = 0; round < 2; round++)
      checks.forEach((check, i) => {
        const [expected, actual] = compare("3.1", doc, i, check)
        expect([i, check.scope, check.value, actual]).toEqual([i, check.scope, check.value, expected])
      })
  })
})

describe("DocumentValidator", () => {
  const raw = {
    openapi: "3.0.3",
    components: {
      schemas: {
        "a/b": { type: "string" },
        Pet: { type: "object", required: ["id"], properties: { id: { type: "integer" }, n: { type: "string" } } },
        Chain: { $ref: "#/components/schemas/Pet" },
        EmptyRequired: { type: "object", required: [] },
        Message: { type: "string", errorMessage: "text expected" },
      },
    },
  }
  const AjvDraft4 = require("ajv-draft-04") as AjvClass
  const addFormats = require("ajv-formats") as (ajv: unknown) => void

  /** Spectral's draft4 instance (or one without meta-schema validation) on a JSON copy of the resolved schema. */
  const draft4 = async (pointer: string, value: unknown, options: { allErrors: boolean; validateSchema?: boolean }) => {
    const { result } = await new Resolver().resolve(structuredClone(raw))
    const schema: unknown = JSON.parse(
      JSON.stringify(
        getIn(
          result,
          pointer
            .split("/")
            .slice(1)
            .map((t) => t.replace(/~1/g, "/")),
        ),
      ),
    )
    const ajv = new AjvDraft4({
      allErrors: options.allErrors,
      meta: true,
      messages: true,
      strict: false,
      allowUnionTypes: true,
      logger: false,
      unicodeRegExp: false,
      ...(options.validateSchema === false ? { validateSchema: false } : {}),
    })
    addFormats(ajv)
    let validate: AjvFunction
    try {
      validate = ajv.compile(schema)
    } catch (error) {
      return { missing: false, message: (error as Error).message }
    }
    return validate(value)
      ? null
      : (validate.errors ?? []).map(({ instancePath, schemaPath, keyword, params, message }) => ({
          instancePath,
          schemaPath,
          keyword,
          params,
          message,
        }))
  }

  it("finds schemas by local pointer, with or without '#'", () => {
    const validator = new DocumentValidator(raw)
    const node = validator.nodeAt("/components/schemas/a~1b")
    expect(node?.raw).toBe(raw.components.schemas["a/b"])
    expect(validator.nodeAt("/components/schemas/a~1b")).toBe(node)
    expect(validator.nodeAt("#/components/schemas/a~1b")).toBe(node)
    expect(validator.nodeAt("/components/schemas/none")).toBeUndefined()
  })

  it("returns Ajv's errors with allErrors", async () => {
    const validator = new DocumentValidator(raw)
    for (const pointer of ["/components/schemas/Pet", "/components/schemas/Chain"]) {
      const node = validator.nodeAt(pointer)
      if (node === undefined) throw new Error("no schema")
      for (const value of [{ id: "1", n: 2 }, {}, { id: 1 }])
        for (const allErrors of [true, false])
          expect(validator.check(node, value, { allErrors })).toEqual(await draft4(pointer, value, { allErrors }))
    }
  })

  it("interprets errorMessage with allErrors only, templates and compile errors included", () => {
    const doc = {
      s: { type: "object", properties: { a: { type: "string" } }, errorMessage: { properties: { a: "bad a ${0/a}" } } },
      t: { $ref: "#/s" },
      u: { properties: { a: { errorMessage: { properties: 1 } } } },
    }
    const validator = new DocumentValidator(doc)
    const messages = (pointer: string, value: unknown, allErrors: boolean): unknown => {
      const node = validator.nodeAt(pointer)
      if (node === undefined) throw new Error("no node")
      const outcome = validator.check(node, value, { allErrors })
      return Array.isArray(outcome) ? outcome.map((e) => e.message) : outcome
    }
    expect(messages("/s", { a: 1 }, true)).toEqual(["bad a 1"])
    expect(messages("/t", { a: 1 }, true)).toEqual(["bad a 1"])
    expect(messages("/s", { a: 1 }, false)).toEqual(["must be string"])
    expect(messages("/u", {}, true)).toEqual({
      missing: false,
      message:
        'keyword "errorMessage" value is invalid at path "#/properties/a": data must be string, data/properties must be object, data must match a schema in anyOf',
    })
    expect(messages("/u", {}, false)).toBeNull()
  })

  it("skips the meta-schema check when asked to", async () => {
    const pointer = "/components/schemas/EmptyRequired"
    const checked = new DocumentValidator(raw)
    const unchecked = new DocumentValidator(raw, { metaValidation: "off" })
    const node = (validator: DocumentValidator) => {
      const found = validator.nodeAt(pointer)
      if (found === undefined) throw new Error("no schema")
      return found
    }
    expect(checked.check(node(checked), {})).toEqual(await draft4(pointer, {}, { allErrors: false }))
    expect(unchecked.check(node(unchecked), {})).toEqual(
      await draft4(pointer, {}, { allErrors: false, validateSchema: false }),
    )
  })

  it("treats an unknown scope as no scope", () => {
    const validator = new DocumentValidator(raw)
    const node = validator.nodeAt("/components/schemas/Pet")
    if (node === undefined) throw new Error("no schema")
    expect(validator.check(node, {}, { scope: "elsewhere" as Scope })).toEqual(validator.check(node, {}))
  })

  it("reports a missing value as Spectral's `schema` function does", () => {
    const validator = new DocumentValidator(raw)
    const node = validator.nodeAt("/components/schemas/Pet")
    if (node === undefined) throw new Error("no schema")
    const path = ["paths", "/a", "get"]
    const context = { path, documentInventory: {}, document: {}, rule: { resolved: true } }
    expect(validator.results(node, undefined, path)).toEqual(
      spectralSchema(undefined, { schema: raw.components.schemas.Pet }, context),
    )
  })

  it("adds oasSchema's ,null with cycles followed as with cycles cut, on the copy of the resolved schema", () => {
    const document = {
      s: { type: "object", properties: { a: { $ref: "#/n" }, b: { type: "string" }, c: { minLength: 2 } } },
      n: { type: "integer", nullable: true },
    }
    const messages = (cycles: "cut" | "follow"): unknown => {
      const validator = new DocumentValidator(document, { nullableMessage: true, cycles })
      const node = validator.nodeAt("/s")
      if (node === undefined) throw new Error("no schema")
      const outcome = validator.check(node, { a: "x", b: 1 }, { allErrors: true })
      return Array.isArray(outcome) ? outcome.map((error) => error.message) : outcome
    }
    expect(messages("follow")).toEqual(["must be integer,null", "must be string"])
    expect(messages("follow")).toEqual(messages("cut"))
    const validator = new DocumentValidator(document, { nullableMessage: true, cycles: "follow" })
    const node = validator.nodeAt("/s")
    if (node === undefined) throw new Error("no schema")
    expect(validator.check(node, { a: "x" })).toEqual(validator.check(node, { a: "x" }))
    expect(validator.check(node, { c: "x" })).toMatchObject([{ message: "must NOT have fewer than 2 characters" }])
  })

  it("repeats a check as a fresh validator makes it, whatever the scopes and allErrors settings checked before", () => {
    // a duplicate in `required` fails the meta-schema on the copy, except in request scope, where the readOnly
    // property leaves `required` (oasExample's relaxRequired)
    const document = {
      s: { type: "object", required: ["a", "a"], properties: { a: { readOnly: true }, b: { type: "string" } } },
    }
    const value = { b: 1 }
    const settings = [
      { scope: "request", allErrors: false },
      { scope: null, allErrors: false },
      { scope: "request", allErrors: true },
      { scope: "response", allErrors: true },
      { scope: null, allErrors: true },
    ] as const
    const fresh = (options: (typeof settings)[number]): unknown => {
      const validator = new DocumentValidator(document)
      const node = validator.nodeAt("/s")
      if (node === undefined) throw new Error("no schema")
      return validator.check(node, value, options)
    }
    const validator = new DocumentValidator(document)
    const node = validator.nodeAt("/s")
    if (node === undefined) throw new Error("no schema")
    for (const options of [...settings, ...settings.toReversed(), ...settings])
      expect(validator.check(node, value, options)).toEqual(fresh(options))
    expect(fresh(settings[0])).toMatchObject([{ keyword: "type" }])
    expect(fresh(settings[1])).toMatchObject({ missing: false })
  })

  it("defaults to the draft4 instance", () => {
    const schema = { type: "number", exclusiveMinimum: true, minimum: 1 }
    const validator = new DocumentValidator({ s: schema })
    const node = validator.nodeAt("/s")
    if (node === undefined) throw new Error("no schema")
    const ajv = new AjvDraft4({
      allErrors: false,
      meta: true,
      messages: true,
      strict: false,
      allowUnionTypes: true,
      logger: false,
      unicodeRegExp: false,
    })
    const validate = ajv.compile(schema)
    expect(validate(1)).toBe(false)
    expect(validator.check(node, 1)).toEqual(
      (validate.errors ?? []).map(({ instancePath, schemaPath, keyword, params, message }) => ({
        instancePath,
        schemaPath,
        keyword,
        params,
        message,
      })),
    )
  })
})
