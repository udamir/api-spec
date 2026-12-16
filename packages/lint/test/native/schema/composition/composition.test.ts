import { describe, expect, it } from "vite-plus/test"
import { discriminatorPropertyRequired } from "../../../../src/native/schema/composition/discriminator-required.ts"
import { schemaRequiredDeclared } from "../../../../src/native/schema/composition/required-declared.ts"
import { schemaCompositionSatisfiable } from "../../../../src/native/schema/composition/satisfiable.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"

const components = (schemas: string, version = "3.1.0"): string =>
  `openapi: ${version}\ninfo: { title: t, version: '1' }\npaths: {}\ncomponents:\n  schemas:\n${schemas}`

describe("schema-required-declared", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(schemaRequiredDeclared)
  })

  it("reads composed branches, the composing schema, its siblings and patternProperties", async () => {
    const doc = components(
      [
        "    Pet: { properties: { name: {} } }",
        "    Cat: { allOf: [{ $ref: '#/components/schemas/Pet' }, { required: [name, claws, age] }, { properties: { claws: {} } }] }",
        "    Loop: { allOf: [{ $ref: '#/components/schemas/Loop' }], required: [x] }",
        "    Map: { patternProperties: { '^x-': {}, '(': {} }, required: [x-a] }",
        "    Strict: { patternProperties: { '^x-': {} }, required: [y, 3] }",
        "    None: { required: [] }",
        "",
      ].join("\n"),
    )
    expect(await lintWith(schemaRequiredDeclared, doc)).toEqual([
      {
        code: "schema-required-declared",
        message: 'Required property "age" is not defined in "properties"',
        path: "components.schemas.Cat.allOf.1.required.2",
        severity: 1,
      },
      {
        code: "schema-required-declared",
        message: 'Required property "x" is not defined in "properties"',
        path: "components.schemas.Loop.required.0",
        severity: 1,
      },
      {
        code: "schema-required-declared",
        message: 'Required property "y" is not defined in "properties"',
        path: "components.schemas.Strict.required.0",
        severity: 1,
      },
    ])
  })
})

describe("schema-composition-satisfiable", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(schemaCompositionSatisfiable)
  })

  it("compares allowed values and the schema's own type", async () => {
    const doc = components(
      [
        "    A: { allOf: [{ enum: [a, b] }, { const: c }] }",
        "    B: { allOf: [{ enum: [a, b] }, { enum: [b] }, { type: string }] }",
        "    C: { type: boolean, allOf: [{ $ref: '#/components/schemas/D' }] }",
        "    D: { type: [number, 'null'] }",
        "    E: { allOf: [] }",
        "",
      ].join("\n"),
    )
    expect(await lintWith(schemaCompositionSatisfiable, doc)).toEqual([
      {
        code: "schema-composition-satisfiable",
        message: '"allOf" combines schemas no value can satisfy: their allowed values share no value',
        path: "components.schemas.A.allOf",
        severity: 1,
      },
      {
        code: "schema-composition-satisfiable",
        message: '"allOf" combines schemas no value can satisfy: their types do not overlap',
        path: "components.schemas.C.allOf",
        severity: 1,
      },
    ])
  })
})

describe("discriminator-property-required", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(discriminatorPropertyRequired)
  })

  it("reads oneOf branches, allOf branches and OpenAPI 3.2 default mappings", async () => {
    const doc = components(
      [
        "    Pet: { oneOf: [{ $ref: '#/components/schemas/Cat' }, { $ref: '#/components/schemas/Dog' }], discriminator: { propertyName: kind } }",
        "    Cat: { allOf: [{ $ref: '#/components/schemas/Base' }] }",
        "    Dog: { required: [kind] }",
        "    Base: { required: [kind], allOf: [{ $ref: '#/components/schemas/Base' }] }",
        "    Any: { anyOf: [{ required: [x] }], discriminator: { propertyName: kind } }",
        "    Default: { discriminator: { propertyName: kind, defaultMapping: Dog } }",
        "    Broken: { discriminator: { mapping: {} } }",
        "    Loop: { allOf: [{ $ref: '#/components/schemas/Loop' }], discriminator: { propertyName: kind } }",
        "",
      ].join("\n"),
      "3.2.0",
    )
    expect(await lintWith(discriminatorPropertyRequired, doc)).toEqual([
      {
        code: "discriminator-property-required",
        message: 'Discriminator property "kind" is not required',
        path: "components.schemas.Any.discriminator.propertyName",
        severity: 0,
      },
      {
        code: "discriminator-property-required",
        message: 'Discriminator property "kind" is not required',
        path: "components.schemas.Loop.discriminator.propertyName",
        severity: 0,
      },
    ])
  })

  it("reads OpenAPI 2.0 and AsyncAPI discriminator names", async () => {
    const swagger =
      "swagger: '2.0'\ninfo: { title: t, version: '1' }\npaths: {}\ndefinitions:\n  A: { discriminator: kind, required: [kind] }\n  B: { discriminator: kind }\n"
    expect(await lintWith(discriminatorPropertyRequired, swagger)).toEqual([
      {
        code: "discriminator-property-required",
        message: 'Discriminator property "kind" is not required',
        path: "definitions.B.discriminator",
        severity: 0,
      },
    ])
    const async =
      "asyncapi: 2.6.0\ninfo: { title: t, version: '1' }\nchannels: {}\ncomponents:\n  schemas:\n    A: { discriminator: kind }\n"
    expect(await lintWith(discriminatorPropertyRequired, async, { family: "asyncapi" })).toEqual([
      {
        code: "discriminator-property-required",
        message: 'Discriminator property "kind" is not required',
        path: "components.schemas.A.discriminator",
        severity: 0,
      },
    ])
  })
})

describe("schema-required-declared edge cases", () => {
  it("counts an invalid pattern as a match and ignores compositions and branches that are no schemas", async () => {
    expect(
      await lintWith(
        schemaRequiredDeclared,
        components("    Pet: { type: object, required: [a], patternProperties: { '(': {} } }\n"),
      ),
    ).toEqual([])
    expect(
      (
        await lintWith(
          schemaRequiredDeclared,
          components("    Pet: { type: object, required: [a], allOf: 3, anyOf: [3] }\n"),
        )
      ).map((result) => result.path),
    ).toEqual(["components.schemas.Pet.required.0"])
  })

  it("reads the properties of the schema a $ref beside required names", async () => {
    const doc = components(
      [
        "    Base: { properties: { p0: {} } }",
        "    View: { $ref: '#/components/schemas/Base', required: [p0, p1] }",
        "",
      ].join("\n"),
    )
    expect((await lintWith(schemaRequiredDeclared, doc)).map((result) => result.message)).toEqual([
      'Required property "p1" is not defined in "properties"',
    ])
  })
})
