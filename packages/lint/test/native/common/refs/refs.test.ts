import { describe, expect, it } from "vite-plus/test"
import type { RuleContext } from "../../../../src/core/index.ts"
import { componentUsed } from "../../../../src/native/common/refs/component-used.ts"
import { refResolvable, unresolvedLocal } from "../../../../src/native/common/refs/ref-resolvable.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"

describe("ref-resolvable", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(refResolvable)
  })

  it("checks local references of the walked data without bundle facts", () => {
    const root = { a: { $ref: "#/b" }, b: { $ref: "#/c" }, d: { $ref: "other.yaml" } }
    expect(unresolvedLocal(root)).toEqual([{ source: null, path: ["b"], ref: "#/c", message: "#/c" }])
    const reports: unknown[] = []
    const ctx = { state: { root }, report: (report: unknown) => reports.push(report) } as unknown as RuleContext<{
      root: unknown
    }>
    refResolvable.rule.finalize?.(ctx)
    expect(reports).toEqual([{ message: 'Reference "#/c" does not resolve', at: ["b", "$ref"] }])
  })

  it("reports in AsyncAPI documents", async () => {
    const doc =
      "asyncapi: 2.6.0\ninfo: { title: t, version: '1' }\nchannels:\n  a:\n    publish:\n      message: { $ref: '#/components/messages/m' }\n"
    expect(
      (await lintWith(refResolvable, doc, { family: "asyncapi" })).filter((r) => r.code === "ref-resolvable"),
    ).toEqual([
      {
        code: "ref-resolvable",
        message: 'Reference "#/components/messages/m" does not resolve',
        path: "channels.a.publish.message.$ref",
        severity: 0,
      },
    ])
  })
})

describe("component-used", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(componentUsed)
  })

  it("counts security schemes named by requirements", async () => {
    const doc = [
      "openapi: 3.2.0",
      "info: { title: t, version: '1' }",
      "paths: {}",
      "components:",
      "  securitySchemes:",
      "    a: { type: http, scheme: basic }",
      "    b: { type: http, scheme: basic }",
      "    c: { type: http, scheme: basic }",
      "security: [{ a: [] }, { '#/components/securitySchemes/b': [] }, 1]",
      "",
    ].join("\n")
    expect(await lintWith(componentUsed, doc)).toEqual([
      {
        code: "component-used",
        message: 'Component "#/components/securitySchemes/c" is not used',
        path: "components.securitySchemes.c",
        severity: 0,
      },
    ])
  })

  it("checks OpenAPI 2.0 definitions and AsyncAPI components", async () => {
    expect(
      await lintWith(
        componentUsed,
        "swagger: '2.0'\ninfo: { title: t, version: '1' }\npaths: {}\ndefinitions: { A: { type: string } }\n",
      ),
    ).toEqual([
      {
        code: "component-used",
        message: 'Component "#/definitions/A" is not used',
        path: "definitions.A",
        severity: 0,
      },
    ])
    const async3 =
      "asyncapi: 3.0.0\ninfo: { title: t, version: '1' }\ncomponents:\n  securitySchemes:\n    k: { type: userPassword }\n"
    expect(await lintWith(componentUsed, async3, { family: "asyncapi" })).toEqual([
      {
        code: "component-used",
        message: 'Component "#/components/securitySchemes/k" is not used',
        path: "components.securitySchemes.k",
        severity: 0,
      },
    ])
  })
})

describe("component-used with an empty fragment", () => {
  it("names no scheme with a requirement key of an empty fragment", async () => {
    const doc = [
      "openapi: 3.2.0",
      "info: { title: t, version: '1' }",
      "paths: {}",
      "components:",
      "  securitySchemes:",
      "    k: { type: http, scheme: basic }",
      "security: [{ '#': [] }]",
      "",
    ].join("\n")
    expect((await lintWith(componentUsed, doc)).map((result) => result.path)).toEqual(["components.securitySchemes.k"])
  })
})
