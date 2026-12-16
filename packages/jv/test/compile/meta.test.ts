import { standardDraft04, expectParity } from "../oracle.ts"
// Meta-schema validation per Spectral Ajv instance, differential against Ajv configured as Spectral configures it:
// ajv-draft-04 (draft4), Ajv with the standard draft-04 and draft-06 added (auto, draft-07 default), Ajv2019
// and Ajv2020. The oracle for meta-schema errors is `ajv.validateSchema(schema)`, for the messages what `compile`
// throws.

import { createRequire } from "node:module"
import { describe, expect, it } from "vite-plus/test"
import { Compiler } from "../../src/compile/compiler.ts"
import { VOCAB_7 } from "../../src/core/constants.ts"
import { MetaRegistry, MetaValidator, metaRegistry, schemaInvalid } from "../../src/compile/meta.ts"
import type { Instance } from "../../src/compile/meta-schemas.ts"
import { Resources } from "../../src/compile/resources.ts"
import { SchemaValidator } from "../../src/standalone/validator.ts"

const require = createRequire(import.meta.url)

interface AjvFunction {
  (value: unknown): boolean
  errors?: Record<string, unknown>[] | null
}
interface AjvInstance {
  compile(schema: unknown): AjvFunction
  validateSchema(schema: unknown): boolean
  getSchema(key: string): AjvFunction | undefined
  addSchema(schema: unknown, key?: string): unknown
  errors?: Record<string, unknown>[] | null
}
type AjvClass = new (options: Record<string, unknown>) => AjvInstance
type Name = Instance["name"]

const CLASSES: Readonly<Record<Name, AjvClass>> = {
  draft4: require("ajv-draft-04") as AjvClass,
  auto: (require("ajv") as { default: AjvClass }).default,
  "draft2019-09": (require("ajv/dist/2019") as { default: AjvClass }).default,
  "draft2020-12": (require("ajv/dist/2020") as { default: AjvClass }).default,
}
const addFormats = require("ajv-formats") as (ajv: AjvInstance) => void
const ajvErrors = require("ajv-errors") as (ajv: AjvInstance) => void

/** One of Spectral's Ajv instances (spectral-functions/src/schema/ajv.ts). */
const spectralAjv = (name: Name, allErrors: boolean): AjvInstance => {
  const ajv = new CLASSES[name]({
    allErrors,
    meta: true,
    messages: true,
    strict: false,
    allowUnionTypes: true,
    logger: false,
    unicodeRegExp: false,
  })
  addFormats(ajv)
  if (allErrors) ajvErrors(ajv)
  if (name === "auto") {
    standardDraft04(ajv)
    ajv.addSchema(require("ajv/dist/refs/json-schema-draft-06.json"))
  }
  return ajv
}

const plain = (errors: readonly Record<string, unknown>[] | null | undefined): unknown[] =>
  (errors ?? []).map(({ instancePath, schemaPath, keyword, params, message }) => ({
    instancePath,
    schemaPath,
    keyword,
    params,
    message,
  }))

/** Ajv's meta-schema errors of a schema (empty when valid), or what validateSchema throws. */
const ajvMetaErrors = (name: Name, schema: unknown, allErrors: boolean): unknown => {
  const ajv = spectralAjv(name, allErrors)
  try {
    return ajv.validateSchema(schema) ? [] : plain(ajv.errors)
  } catch (error) {
    return { missing: false, message: (error as Error).message }
  }
}

/** What `compile` throws (or `null`). */
const ajvCompileError = (name: Name, schema: unknown, allErrors: boolean): unknown => {
  try {
    spectralAjv(name, allErrors).compile(schema)
    return null
  } catch (error) {
    return { missing: false, message: (error as Error).message }
  }
}

/** The registry's outcome in the oracle's shape: the meta-schema errors, or the issue. */
const metaErrors = (name: Name, schema: unknown, allErrors: boolean): unknown => {
  const found = metaRegistry(name).find(schema)
  return "errors" in found ? found.errors(schema, allErrors) : found
}

const D4 = "http://json-schema.org/draft-04/schema#"
const D6 = "http://json-schema.org/draft-06/schema#"
const D7 = "http://json-schema.org/draft-07/schema#"
const D2019 = "https://json-schema.org/draft/2019-09/schema"
const D2020 = "https://json-schema.org/draft/2020-12/schema"

const SCHEMAS: Readonly<Record<Name, readonly unknown[]>> = {
  draft4: [
    { type: "string" },
    { type: 5 },
    { minimum: "x", maxLength: -1 },
    { required: [] },
    { exclusiveMinimum: 5 },
    { properties: { a: { type: "nope" }, b: { enum: [] } } },
    { $schema: D4, items: [1] },
    { $schema: "http://json-schema.org/draft-04/schema", type: ["string", "string"] },
    { $schema: "", type: 1 },
    { $schema: 5 },
    { $schema: D7 },
    { $schema: "http://json-schema.org/schema", type: "string" },
  ],
  auto: [
    { type: "string" },
    { type: 5 },
    { minLength: -1, maxItems: "x" },
    { $id: 5 },
    { items: [1], format: 5 },
    { $schema: D7, propertyNames: 5 },
    { $schema: "", type: 1 },
    { $schema: D4, exclusiveMinimum: 5, type: "string" },
    { $schema: D4, minimum: "x" },
    { $schema: D4, exclusiveMinimum: true, minimum: 1, multipleOf: 0 },
    { $schema: "http://json-schema.org/draft-04/schema", exclusiveMaximum: true },
    { $schema: `${D4}/definitions/positiveInteger` },
    { $schema: D6, examples: 5 },
    { $schema: D6, type: "string" },
    { $schema: "http://json-schema.org/schema", type: 1 },
    { $schema: "http://json-schema.org/schema#", type: "string" },
    { $schema: 5 },
    { $schema: "http://example.com/unknown" },
    { $schema: D2020 },
  ],
  "draft2019-09": [
    { type: "string" },
    { type: 5 },
    { $anchor: "1bad", minContains: -1 },
    { $recursiveAnchor: "x" },
    { $schema: D2019, dependentRequired: { a: [1] } },
    { $schema: "http://json-schema.org/schema", type: 1 },
    { $schema: D7 },
    { $schema: [] },
  ],
  "draft2020-12": [
    { type: "string" },
    { type: 5 },
    { prefixItems: {}, unevaluatedProperties: 5 },
    { $dynamicAnchor: "1x" },
    { $schema: D2020, $defs: { a: { minimum: "x" } } },
    { $schema: "http://json-schema.org/schema", type: 1 },
    { $schema: "https://json-schema.org/draft/2020-12/meta/validation", type: 1, minimum: "x" },
    { $schema: D2019 },
    { $schema: null },
  ],
}

describe("MetaRegistry.find and MetaValidator.errors", () => {
  for (const name of Object.keys(SCHEMAS) as Name[]) {
    for (const schema of SCHEMAS[name]) {
      if (name === "draft4" && JSON.stringify(schema).includes('"http://json-schema.org/schema"')) continue
      for (const allErrors of [false, true]) {
        it(`${name} allErrors=${allErrors}: ${JSON.stringify(schema)}`, () => {
          expect(metaErrors(name, schema, allErrors)).toEqual(ajvMetaErrors(name, schema, allErrors))
        })
      }
    }
  }

  it("finds the same meta-schemas after its memo of $schema ids fills", () => {
    const registry = new MetaRegistry(metaRegistry("auto").instance)
    for (let i = 0; i < 300; i++)
      expect(registry.find({ $schema: `https://example.com/s${i}` })).toEqual({
        missing: false,
        message: `no schema with key or ref "https://example.com/s${i}"`,
      })
    expect(registry.find({ $schema: "http://json-schema.org/draft-07/schema#" })).toBeInstanceOf(MetaValidator)
  })

  it("reads the keywords of a schema with another prototype, inherited ones included", () => {
    const schema = Object.assign(Object.create({ minimum: 3 }) as object, { type: "number" })
    expectParity(schema, [1, 5, "a"], ["draft7", "draft2020-12"])
  })

  it("treats http://json-schema.org/schema as the default meta-schema in every instance", () => {
    expectParity({ $schema: "http://json-schema.org/schema", type: "string" }, [1, "a"], ["draft4", "draft7"])
  })
})

describe("schemaInvalid", () => {
  it("words the meta-schema errors as the error Ajv's compile throws", () => {
    const cases: [Name, unknown][] = [
      ["draft4", { type: 5, minimum: "x" }],
      ["auto", { type: 5, properties: { a: { minLength: -1 } } }],
      ["draft2019-09", { $anchor: "1bad" }],
      ["draft2020-12", { prefixItems: {} }],
    ]
    for (const [name, schema] of cases) {
      for (const allErrors of [false, true]) {
        const found = metaRegistry(name).find(schema)
        if (!("errors" in found)) throw new Error("no meta-schema")
        expect(schemaInvalid(found.errors(schema, allErrors))).toEqual(ajvCompileError(name, schema, allErrors))
      }
    }
  })
})

describe("MetaValidator.valid", () => {
  it("gives Ajv's verdict, memoized per schema object", () => {
    const found = metaRegistry("auto").find({})
    if (!("valid" in found)) throw new Error("no meta-schema")
    const invalid = { type: 5 }
    const valid = { type: "string" }
    for (let round = 0; round < 2; round++) {
      expect(found.valid(invalid)).toBe(spectralAjv("auto", false).validateSchema(invalid))
      expect(found.valid(valid)).toBe(spectralAjv("auto", false).validateSchema(valid))
    }
  })

  it("checks a non-object schema against the meta-schema", () => {
    for (const name of ["draft4", "auto", "draft2020-12"] as const) {
      const found = metaRegistry(name).find(undefined)
      if (!("valid" in found)) throw new Error("no meta-schema")
      const validator = spectralAjv(name, false).getSchema(metaRegistry(name).instance.defaultMeta)
      for (const value of [true, false, 1, "x", null]) expect(found.valid(value)).toBe(validator?.(value))
    }
  })

  it("is one validator per meta-schema", () => {
    const registry = metaRegistry("auto")
    expect(registry.find({ $schema: D7 })).toBe(registry.find({}))
    expect(registry.find({ $schema: D6 })).not.toBe(registry.find({}))
    expect(metaRegistry("auto")).toBe(registry)
  })
})

const ajvOutcome = (name: Name, schema: unknown, value: unknown): unknown => {
  const validate = spectralAjv(name, false).compile(schema)
  return validate(value) ? null : plain(validate.errors)
}

describe("MetaRegistry.node (references into the meta-schemas)", () => {
  it("validates values against a meta-schema referenced from a schema, as Ajv compiles it", () => {
    const cases: [Name, unknown, unknown][] = [
      ["auto", { $ref: D7 }, { type: "string", format: "x" }],
      ["auto", { $ref: D6 }, { $id: "not a uri ::", type: "string" }],
      ["auto", { $ref: `${D7}/definitions/nonNegativeInteger` }, -1],
      ["auto", { $ref: `${D6}/definitions/nonNegativeInteger` }, -1],
      ["auto", { $ref: `${D7}/definitions/stringArray` }, [1]],
      ["auto", { $ref: `${D7}/properties/default` }, { any: "value" }],
      ["draft2020-12", { $ref: "https://json-schema.org/draft/2020-12/meta/validation#/$defs/nonNegativeInteger" }, -1],
    ]
    for (const [name, schema, value] of cases) {
      const dialect = name === "auto" ? "draft7" : name
      expect(new SchemaValidator().check(schema, value, { dialect })).toEqual(ajvOutcome(name, schema, value))
    }
  })

  it("does not resolve the draft-04 meta-schema from the default instance (no Spectral draft-04 variant)", () => {
    const schema = { $ref: D4 }
    expect(new SchemaValidator().check(schema, { exclusiveMinimum: 5 }, { dialect: "draft7" })).toEqual({
      missing: true,
      message: (ajvCompileError("auto", schema, false) as { message: string }).message,
    })
  })

  it("follows references inside meta-schemas reached by $ref", () => {
    expectParity({ $ref: "http://json-schema.org/draft-07/schema#" }, [{ type: 5 }, { minLength: -1 }, {}], ["draft7"])
    expectParity({ $ref: "http://json-schema.org/draft-07/schema#/properties/items" }, [5, {}], ["draft7"])
    expectParity({ $ref: "https://json-schema.org/draft/2020-12/schema" }, [{ minLength: -1 }, {}], ["draft2020-12"])
  })

  it("compiles a meta-schema node once per raw object, and boolean subschemas as such", () => {
    const registry = metaRegistry("auto")
    const root = registry.resources().root
    expect(registry.node(root)).toBe(registry.node(root))
    expect(registry.node(true).raw).toBe(true)
  })
})

const instance = (metas: Instance["metas"]): Instance => ({
  name: "auto",
  vocab: VOCAB_7,
  metas,
  defaultMeta: "http://example.com/meta",
})

describe("MetaRegistry with other meta-schema lists", () => {
  it("does not register meta-schemas without an id", () => {
    const registry = new MetaRegistry(
      instance([
        { schema: true, idKey: "$id", formats: false },
        { schema: { type: "object" }, idKey: "$id", formats: false },
        { schema: { $id: "http://example.com/meta", required: ["x"] }, idKey: "$id", formats: false },
      ]),
    )
    const found = registry.find({})
    if (!("errors" in found)) throw new Error("no meta-schema")
    expect(found.errors({}, false).map((e) => e.message)).toEqual(["must have required property 'x'"])
    expect(registry.find({ $schema: "http://example.com/other" })).toEqual({
      missing: false,
      message: 'no schema with key or ref "http://example.com/other"',
    })
  })

  it("has empty resources without meta-schemas", () => {
    const registry = new MetaRegistry(instance([]))
    expect(registry.resources().root).toBeUndefined()
    expect(registry.resources()).toBe(registry.resources())
    expect(registry.find({})).toEqual({
      missing: false,
      message: 'no schema with key or ref "http://example.com/meta"',
    })
  })

  it("falls back to the default instance for an unknown name", () => {
    expect(metaRegistry("unknown" as Name).instance.name).toBe("auto")
  })

  it("prepares a MetaValidator from any compiler", () => {
    const meta = { required: ["a"] }
    const compiler = new Compiler(new Resources(meta, { idKey: "$id", cuts: false }), { vocab: VOCAB_7 })
    const validator = new MetaValidator(compiler, meta)
    expect(validator.valid({ a: 1 })).toBe(true)
    expect(validator.errors({}, true).map((e) => e.message)).toEqual(["must have required property 'a'"])
  })
})
