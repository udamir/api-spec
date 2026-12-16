import type { ValidationError } from "@api-spec/jv"
import { describe, expect, it } from "vite-plus/test"
import { findingsOf } from "../../../../src/native/asyncapi/structure/findings.ts"

const error = (instancePath: string, schemaPath: string, keyword: string, params: Record<string, unknown> = {}) =>
  ({ instancePath, schemaPath, keyword, params, message: "m" }) as ValidationError

describe("findingsOf", () => {
  it("drops aggregates and the Reference Object alternative", () => {
    expect(
      findingsOf([
        error("/a", "#/oneOf", "oneOf"),
        error("/a", "#/required", "required", { missingProperty: "$ref" }),
        error("/a", "#/required", "required", { missingProperty: "b" }),
        error("/a", "#/additionalProperties", "additionalProperties", { additionalProperty: "c" }),
        error("/a/d", "#/type", "type", { type: "string" }),
      ]),
    ).toEqual([
      { kind: "missing", path: ["a"], member: "b" },
      { kind: "unexpected", path: ["a", "c"], member: "c" },
      { kind: "invalid", path: ["a", "d"], error: error("/a/d", "#/type", "type", { type: "string" }) },
    ])
  })

  it("keeps the alternative with the fewest errors at a value", () => {
    const findings = findingsOf([
      error("/m", "#/oneOf/1/oneOf/0/required", "required", { missingProperty: "oneOf" }),
      error("/m", "#/oneOf/1/oneOf/0/additionalProperties", "additionalProperties", { additionalProperty: "payload" }),
      error("/m", "#/oneOf/1/oneOf/1/additionalProperties", "additionalProperties", { additionalProperty: "foo" }),
    ])
    expect(findings).toEqual([{ kind: "unexpected", path: ["m", "foo"], member: "foo" }])
  })

  it("drops a lone alternative at a value whose errors continue further down", () => {
    const findings = findingsOf([
      error("/m", "#/anyOf/0/required", "required", { missingProperty: "oneOf" }),
      error("/m/c", "#/required", "required", { missingProperty: "x" }),
      error("/n", "#/anyOf/0/required", "required", { missingProperty: "y" }),
    ])
    expect(findings).toEqual([
      { kind: "missing", path: ["m", "c"], member: "x" },
      { kind: "missing", path: ["n"], member: "y" },
    ])
  })

  it("keeps the first of alternatives with as many errors", () => {
    const findings = findingsOf([
      error("/m", "#/oneOf/1/required", "required", { missingProperty: "b" }),
      error("/m", "#/oneOf/0/required", "required", { missingProperty: "a" }),
    ])
    expect(findings).toEqual([{ kind: "missing", path: ["m"], member: "a" }])
  })
})
