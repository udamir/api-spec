import { describe, expect, it } from "vite-plus/test"
import { checkExamples, expectExamples, lintWith } from "./lint-with.ts"
import { DOCUMENTS, infoDescription, variant } from "./fixtures.ts"

const everyTop = (family: "graphapi" | "protoapi") =>
  variant({
    families: [family],
    rule: {
      paths: {
        [family]: { "/*": { visit: (node, ctx) => ctx.report({ message: `Member ${String(node.key)}` }) } },
      },
    },
  })

describe("lintWith", () => {
  it("lints a document with one rule and gives sorted result lines", async () => {
    expect(await lintWith(infoDescription, DOCUMENTS.INVALID)).toEqual([
      { code: "info-description-sample", message: 'Info has no "description"', path: "info", severity: 1 },
    ])
    expect(await lintWith(infoDescription, DOCUMENTS.VALID)).toEqual([])
  })

  it("applies options and checks them against the declarations", async () => {
    const empty = DOCUMENTS.INVALID.replace("paths:", "  description: ''\npaths:")
    expect(await lintWith(infoDescription, empty)).toHaveLength(1)
    expect(await lintWith(infoDescription, empty, { options: { allowEmpty: true } })).toEqual([])
    await expect(lintWith(infoDescription, empty, { options: { allowEmpty: "yes" } })).rejects.toThrow(
      '"info-description-sample" options: "allowEmpty" must be a boolean',
    )
  })

  it("lints JSON documents and keeps the other results of the run", async () => {
    const json = '{"openapi":"3.1.0","info":{"title":"t","version":"1"},"paths":{},"paths":{}}'
    const results = await lintWith(infoDescription, json, { family: "openapi" })
    expect(results.map((result) => result.code)).toContain("info-description-sample")
  })

  it("names GraphQL and protobuf documents for their parsers", async () => {
    const graphql = variant({ families: ["graphapi"], rule: {} })
    expect(await lintWith(graphql, "type Query { a: Int }")).toEqual([])
    const proto = variant({ families: ["protoapi"], rule: {} })
    expect(await lintWith(proto, 'syntax = "proto3";\npackage a.v1;\n')).toEqual([])
  })

  it("runs rules on GraphQL and protobuf documents", async () => {
    expect((await lintWith(everyTop("graphapi"), "type Query { a: Int }")).length).toBeGreaterThan(0)
    const proto = await lintWith(everyTop("protoapi"), 'syntax = "proto3";\npackage a.v1;\nmessage M {}\n', {
      file: "a/v1/a.proto",
    })
    expect(proto.length).toBeGreaterThan(0)
  })

  it("finds catalog rules by id and family", async () => {
    await expect(lintWith("no-such-rule", DOCUMENTS.VALID)).rejects.toThrow('no native rule "no-such-rule"')
    await expect(lintWith("no-such-rule", DOCUMENTS.VALID, { family: "openapi" })).rejects.toThrow(
      'no native rule "no-such-rule" for openapi',
    )
  })

  it("runs a pack rule with its pack's severity", async () => {
    const pack = variant({ pack: "security", category: "security" })
    expect((await lintWith(pack, DOCUMENTS.INVALID))[0]?.severity).toBe(0)
  })
})

describe("checkExamples", () => {
  it("accepts examples that behave as stated", async () => {
    await expectExamples(infoDescription)
  })

  it("reports missing kinds, wrong verdicts, wrong messages and badly styled messages", async () => {
    const swapped = variant({
      examples: [
        { kind: "valid", document: DOCUMENTS.INVALID },
        { kind: "invalid", document: DOCUMENTS.VALID },
        { kind: "invalid", document: DOCUMENTS.INVALID, messages: ["Other"], options: { allowEmpty: true } },
      ],
    })
    expect(await checkExamples(swapped)).toEqual([
      'example 0 (valid) reports: Info has no "description"',
      "example 1 (invalid) reports nothing",
      'example 2 (invalid) reports ["Info has no \\"description\\""], not ["Other"]',
    ])
    const styled = variant({
      rule: { ...infoDescription.rule, messages: { missing: "info has no description." } },
      examples: [{ kind: "invalid", document: DOCUMENTS.INVALID, family: "openapi" }],
    })
    expect(await checkExamples(styled)).toEqual([
      "has no valid example",
      'example 0 (invalid): message "info has no description." does not start with a capital letter, a digit or a quoted name',
      'example 0 (invalid): message "info has no description." ends with a period',
    ])
  })
})
