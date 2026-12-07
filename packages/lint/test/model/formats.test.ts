import * as spectral from "@stoplight/spectral-formats"
import fc from "fast-check"
import { createRequire } from "node:module"
import { runInNewContext } from "node:vm"
import { describe, expect, it } from "vite-plus/test"
import * as formats from "../../src/model/formats.ts"

type Predicate = ((document: unknown, source?: string | null) => boolean) & { displayName?: string }

// Every Spectral format export, by name. The edge cases below are converted from Spectral's formats tests
// (stoplightio/spectral v6.17.1, packages/formats/src/__tests__, Apache-2.0) plus cases of our own.
const NAMES = Object.keys(spectral).filter((name) => typeof Reflect.get(spectral, name) === "function")
const FORMAT_NAMES = NAMES.filter((name) => !["extractDraftVersion", "detectDialect"].includes(name))

const pick = (module: object, name: string): Predicate => Reflect.get(module, name) as Predicate

const VERSIONS: unknown[] = [
  "2.0.0",
  "2",
  "2.0",
  "3.0",
  "1.0",
  "3.0.0",
  "3",
  "3.1.0",
  "3.0.3",
  "3.2",
  "3.2.0",
  "3.2.1",
  "3.1",
  "3.1.1",
  "3.1.3",
  "4.0",
  "2.0.",
  "2.0.01",
  "2.1.0",
  "2.1.37",
  "2.9.0",
  "2.9.3",
  "2.0.17",
  "2.2.0",
  "2.3.0",
  "2.4.0",
  "2.5.0",
  "2.6.0",
  "2.6.1",
  "3.0.1",
  "3.1.0",
  "3.10.0",
  "03.0.0",
  "1.0.0",
  "1.0.1",
  "1.0.99",
  "1.1.0",
  "0.1",
  "0.1.0",
  "0.10",
  " 3.0",
  "3x",
  "2e0",
  2,
  3,
  3.1,
  2.0,
  0.1,
  null,
  true,
  [3],
  ["2", "0"],
  {},
  "",
]

const SCHEMAS: unknown[] = [
  "http://json-schema.org/schema#",
  "https://json-schema.org/schema#",
  "http://json-schema.org/hyper-schema#",
  "http://json-schema.org/draft-04/schema#",
  "http://json-schema.org/draft-04/hyper-schema#",
  "https://json-schema.org/draft-04/schema",
  "http://json-schema.org/draft-06/schema#",
  "http://json-schema.org/draft-06/hyper-schema#",
  "http://json-schema.org/draft-07/schema#",
  "https://json-schema.org/draft-07/hyper-schema",
  "https://json-schema.org/draft/2019-09/schema",
  "https://json-schema.org/draft/2020-12/schema#",
  "http://json-schema.org/draft/2020-12/hyper-schema",
  "https://json-schema.org/draft/2021-01/schema",
  "//json-schema.org/",
  "2.0",
  "json-schema",
  2,
  null,
]

const LOOSE: unknown[] = [
  { type: "string" },
  { type: "null" },
  { type: "foo" },
  { type: 1 },
  { type: undefined },
  { type: null },
  { type: ["string", "null"] },
  { type: ["string", "foo"] },
  { type: [] },
  { allOf: [] },
  { oneOf: [] },
  { anyOf: [] },
  { not: {} },
  { if: {} },
  { allOf: 0 },
  { allOf: "" },
  { allOf: null },
  { allOf: undefined },
  { enum: ["1"] },
  { enum: [] },
  { enum: 2 },
  { enum: {} },
  { enum: null },
  { type: "foo", allOf: [] },
  { type: "string", allOf: null },
  { else: {} },
]

const documents = (): unknown[] => [
  ...["swagger", "openapi", "asyncapi", "arazzo", "protoapi"].flatMap((key) => VERSIONS.map((v) => ({ [key]: v }))),
  ...SCHEMAS.map(($schema) => ({ $schema })),
  ...LOOSE,
  {},
  null,
  undefined,
  "openapi: 3.0.0",
  42,
  [],
  [{ openapi: "3.0.0" }],
  { swagger: "2.0", openapi: "3.1.0", asyncapi: "2.6.0", $schema: "http://json-schema.org/draft-07/schema#" },
  Object.create(null),
  Object.assign(Object.create(null), { openapi: "3.1.0" }),
  Object.assign(Object.create({ openapi: "3.0.0" }), {}),
  new (class Foo {
    openapi = "3.0.0"
  })(),
  new Map([["openapi", "3.0.0"]]),
  runInNewContext('({ openapi: "3.2.0", asyncapi: "3.1.0", type: "object" })'),
]

const agree = (document: unknown): string[] => {
  const differences: string[] = []
  for (const name of FORMAT_NAMES) {
    const expected = pick(spectral, name)(document, null)
    const actual = pick(formats, name)(document, null)
    if (expected !== actual) differences.push(`${name}: spectral ${expected}, ours ${actual}`)
  }
  return differences
}

describe("Spectral formats", () => {
  it("exports every Spectral format with the same display name", () => {
    expect(FORMAT_NAMES).toHaveLength(26)
    for (const name of FORMAT_NAMES) expect(pick(formats, name).displayName).toBe(pick(spectral, name).displayName)
    expect(formats.asyncApi2).toBe(formats.aas2)
    expect(formats.asyncapi2).toBe(formats.aas2)
  })

  it("detects like Spectral on the converted edge cases", () => {
    const docs = documents()
    for (const document of docs) expect(agree(document), JSON.stringify(document)).toEqual([])
  })

  it("detects like Spectral on generated documents", () => {
    const version = fc.oneof(
      fc.constantFrom(...VERSIONS),
      fc.stringMatching(/^[0-4](\.[0-9]{1,2}){0,3}\.?$/),
      fc.integer({ min: -1, max: 5 }),
      fc.double({ min: 0, max: 5, noNaN: true }),
    )
    const member = fc.constantFrom("swagger", "openapi", "asyncapi", "arazzo", "protoapi", "$schema")
    const document = fc.oneof(
      fc.dictionary(member, version),
      fc.record({ $schema: fc.oneof(fc.constantFrom(...SCHEMAS), fc.webUrl()) }),
      fc.dictionary(fc.constantFrom("type", "enum", "allOf", "oneOf", "anyOf", "not", "if"), fc.jsonValue()),
      fc.jsonValue(),
    )
    fc.assert(
      fc.property(document, (doc) => agree(doc).length === 0),
      { numRuns: 3000 },
    )
  })

  it("extracts draft versions and dialects like Spectral", () => {
    for (const $schema of SCHEMAS) {
      expect(formats.detectDialect({ $schema })).toBe(spectral.detectDialect({ $schema }))
      if (typeof $schema === "string")
        expect(formats.extractDraftVersion($schema)).toBe(spectral.extractDraftVersion($schema))
    }
    expect(formats.detectDialect(null)).toBeNull()
  })
})

describe("protoapi format", () => {
  it.each(["0.1", "0.2", "0.1.0", "0.10"])("recognizes %s", (version) => {
    expect(formats.protoapi({ protoapi: version })).toBe(true)
  })

  it.each([0.1, "1.0", "0", "0.1.0.1", "v0.1", null, undefined])("does not recognize %s", (version) => {
    expect(formats.protoapi({ protoapi: version })).toBe(false)
  })

  it("needs a plain object", () => {
    expect(formats.protoapi(null)).toBe(false)
    expect(formats.protoapi([{ protoapi: "0.1" }])).toBe(false)
    expect(formats.protoapi.displayName).toBe("ProtoAPI 0.x")
  })
})

describe("detectFormats", () => {
  it("returns the matching formats in the given order", () => {
    const found = formats.detectFormats({ openapi: "3.1.0" })
    expect([...found].map((f) => f.displayName)).toEqual(["OpenAPI 3.x", "OpenAPI 3.1.x"])
    expect(formats.detectFormats({ openapi: "3.1.0" }, [formats.oas3_1, formats.oas2], "a.yaml").size).toBe(1)
    expect(formats.detectFormats({ foo: 1 }).size).toBe(0)
  })

  it("passes the source to every format", () => {
    const sources: unknown[] = []
    const custom = Object.assign((_doc: unknown, source?: string | null) => sources.push(source) > 0, {
      displayName: "Custom",
    })
    formats.detectFormats({}, [custom], "a.json")
    formats.detectFormats({}, [custom])
    expect(sources).toEqual(["a.json", null])
  })
})

const detected = (doc: unknown) => [
  ...formats.detectFormats(doc, [...formats.ALL_FORMATS, formats.arazzo1, formats.arazzo1_1]),
]

describe("familyOf and versionOf", () => {
  it.each([
    [{ swagger: "2.0" }, "openapi", "2.0"],
    [{ openapi: "3.0.3" }, "openapi", "3.0"],
    [{ openapi: "3.1.0" }, "openapi", "3.1"],
    [{ openapi: "3.2.1" }, "openapi", "3.2"],
    [{ openapi: "3.5.0" }, "openapi", "3"],
    [{ asyncapi: "2.0.0" }, "asyncapi", "2.0"],
    [{ asyncapi: "2.6.0" }, "asyncapi", "2.6"],
    [{ asyncapi: "2.7.0" }, "asyncapi", "2"],
    [{ asyncapi: "3.0.0" }, "asyncapi", "3.0"],
    [{ asyncapi: "3.1.0" }, "asyncapi", "3.1"],
    [{ protoapi: "0.1" }, "protoapi", "0"],
    [{ $schema: "http://json-schema.org/draft-07/schema#" }, "json-schema", "draft7"],
    [{ type: "object" }, "json-schema", null],
    [{ arazzo: "1.0.0" }, "arazzo", "1.0"],
    [{ arazzo: "1.1.0" }, "arazzo", "1.1"],
    [{ arazzo: "1.0.x" }, "arazzo", "1"],
    [{ arazzo: "1.2.0" }, "unknown", null],
    [{}, "unknown", null],
  ])("%j is %s %s", (doc, family, version) => {
    expect(formats.familyOf(detected(doc))).toBe(family)
    expect(formats.versionOf(detected(doc))).toBe(version)
  })

  it("prefers ProtoAPI, OpenAPI, AsyncAPI, Arazzo, JSON Schema and ignores unknown formats", () => {
    const custom = Object.assign(() => true, { displayName: "Custom" })
    expect(formats.familyOf([formats.jsonSchemaLoose, formats.aas2, formats.oas3])).toBe("openapi")
    expect(formats.familyOf([formats.oas3, formats.protoapi])).toBe("protoapi")
    expect(formats.familyOf([formats.arazzo1_0, formats.jsonSchemaLoose])).toBe("arazzo")
    expect(formats.familyOf([custom])).toBe("unknown")
    expect(formats.versionOf([custom])).toBeNull()
    expect(formats.versionOf([formats.oas3_1, formats.oas3, formats.aas2_6])).toBe("3.1")
  })
})

const { Resolver } = createRequire(import.meta.url)("@stoplight/spectral-ref-resolver") as {
  Resolver: new () => { resolve(data: unknown): Promise<{ result: unknown }> }
}

/** Spectral's detection on Spectral's resolved tree (json-ref-resolver's dereference), by format name. */
const spectralOnResolved = async (document: unknown): Promise<string[]> => {
  const { result } = await new Resolver().resolve(document)
  return FORMAT_NAMES.filter((name) => pick(spectral, name)(result, null))
}

const oursAsWritten = (document: unknown): string[] =>
  FORMAT_NAMES.filter((name) => pick(formats, name)(document, null))

const KNOWN = [...formats.ALL_FORMATS, formats.arazzo1, formats.arazzo1_1]

describe("detectableAsWritten", () => {
  it("holds where no member a format reads is or holds a $ref object", () => {
    expect(formats.detectableAsWritten({ openapi: "3.1.0", paths: { $ref: "#/x" } }, KNOWN)).toBe(true)
    expect(formats.detectableAsWritten({ openapi: { $ref: "#/v" } }, KNOWN)).toBe(false)
    expect(formats.detectableAsWritten({ asyncapi: [[{ $ref: "#/v" }]] }, KNOWN)).toBe(false)
    expect(formats.detectableAsWritten({ type: ["string", { $ref: "#/t" }] }, KNOWN)).toBe(false)
    expect(formats.detectableAsWritten({ allOf: { $ref: "#/a" } }, KNOWN)).toBe(false)
    expect(formats.detectableAsWritten(Object.create({ $schema: { $ref: "#/s" } }), KNOWN)).toBe(false)
    expect(formats.detectableAsWritten({ $ref: "#/a" }, KNOWN)).toBe(false)
    expect(formats.detectableAsWritten([{ $ref: "#/a" }], KNOWN)).toBe(true)
    expect(formats.detectableAsWritten("text", KNOWN)).toBe(true)
    expect(formats.detectableAsWritten(null, KNOWN)).toBe(true)
  })

  it("does not hold for a format of the ruleset's own", () => {
    const custom = Object.assign(() => true, { displayName: "Custom" })
    expect(formats.detectableAsWritten({ openapi: "3.1.0" }, [formats.oas3, custom])).toBe(false)
  })

  it("gives Spectral's detection on the resolved tree where it holds (generated documents with references)", async () => {
    const value = fc.oneof(
      fc.constantFrom(...VERSIONS, ...SCHEMAS, "object", "string", "foo"),
      fc.jsonValue({ maxDepth: 2 }),
    )
    const ref = fc.constantFrom("#/defs/a", "#/defs/b", "#/defs/c", "#/nope", "#/defs")
    const member = fc.oneof(
      { weight: 3, arbitrary: value },
      { weight: 2, arbitrary: ref.map(($ref) => ({ $ref })) },
      {
        weight: 1,
        arbitrary: fc.array(
          fc.oneof(
            value,
            ref.map(($ref) => ({ $ref })),
          ),
          { maxLength: 3 },
        ),
      },
    )
    const key = fc.constantFrom(
      "swagger",
      "openapi",
      "asyncapi",
      "arazzo",
      "protoapi",
      "graphapi",
      "$schema",
      "type",
      "enum",
      "allOf",
      "oneOf",
      "anyOf",
      "not",
      "if",
      "info",
    )
    const document = fc.record({
      members: fc.dictionary(key, member, { maxKeys: 4 }),
      defs: fc.record({ a: value, b: value, c: fc.array(value, { maxLength: 2 }) }),
    })
    let held = 0
    await fc.assert(
      fc.asyncProperty(document, async ({ members, defs }) => {
        // a parsed document: plain objects (the generator's records have no prototype)
        const doc: unknown = JSON.parse(JSON.stringify({ ...members, defs }))
        if (!formats.detectableAsWritten(doc, KNOWN)) return true
        held++
        return JSON.stringify(oursAsWritten(doc)) === JSON.stringify(await spectralOnResolved(doc))
      }),
      { numRuns: 1500 },
    )
    expect(held).toBeGreaterThan(300)
  })
})
