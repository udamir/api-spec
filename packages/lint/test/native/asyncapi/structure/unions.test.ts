import type { ValidationError } from "@api-spec/jv"
import { describe, expect, it } from "vite-plus/test"
import { resolveUnions } from "../../../../src/native/asyncapi/structure/unions.ts"

const error = (instancePath: string, keyword: string, params: Record<string, unknown> = {}) =>
  ({ instancePath, schemaPath: "#", keyword, params, message: "m" }) as ValidationError

const DEFINITIONS = [
  { properties: { type: { const: "a" } }, required: ["x"] },
  { properties: { type: { enum: ["b"] } }, required: ["y", "z"] },
  { properties: { type: { enum: ["b"] } }, required: ["y"] },
  { properties: { type: true } },
  {},
]

const validate = (schema: unknown, value: unknown): ValidationError[] =>
  ((schema as { required?: string[] }).required ?? [])
    .filter((name) => !Object.hasOwn(value as object, name))
    .map((name) => error("", "required", { missingProperty: name }))

describe("resolveUnions", () => {
  it("replaces the errors of a union position by those of its closest alternative", () => {
    const root = { s: { type: "b", y: 1 }, t: { inner: { type: "q" } } }
    const errors = [
      error("/s/type", "const", { allowedValue: "a" }),
      error("/s", "required", { missingProperty: "x" }),
      error("/s/type", "enum", { allowedValues: ["c"] }),
      error("/s/deep", "type"),
      error("/other", "type"),
    ]
    expect(resolveUnions(errors, root, DEFINITIONS, validate)).toEqual([error("/other", "type")])
    const missing = { s: { type: "b" } }
    expect(resolveUnions(errors.slice(0, 3), missing, DEFINITIONS, validate)).toEqual([
      error("/s", "required", { missingProperty: "y" }),
    ])
  })

  it("names every allowed value when no alternative allows the type", () => {
    const errors = [
      error("/s/type", "const", { allowedValue: "a" }),
      error("/s/type", "enum", { allowedValues: ["b", "a"] }),
      error("/s/type", "enum", { allowedValues: "broken" }),
      error("/s/type/x", "type"),
    ]
    expect(resolveUnions(errors, { s: { type: "z" } }, DEFINITIONS, validate)).toEqual([
      {
        instancePath: "/s/type",
        schemaPath: "#/properties/type/enum",
        keyword: "enum",
        params: { allowedValues: ["a", "b"] },
        message: "",
      },
    ])
  })

  it("resolves the outermost of nested union positions only, and leaves single rejections", () => {
    const errors = [
      error("/s/type", "enum", { allowedValues: ["c"] }),
      error("/s/type", "enum", { allowedValues: ["d"] }),
      error("/s/n/type", "enum", { allowedValues: ["c"] }),
      error("/s/n/type", "enum", { allowedValues: ["d"] }),
      error("/t/type", "enum", { allowedValues: ["c"] }),
    ]
    expect(resolveUnions(errors, { s: { type: "a", x: 1, n: { type: "a" } } }, DEFINITIONS, validate)).toEqual([
      error("/t/type", "enum", { allowedValues: ["c"] }),
    ])
  })
})
