import { describe, expect, it } from "vite-plus/test"
import { pathNoQuery } from "../../../../src/native/openapi/paths/no-query.ts"
import { pathNoTrailingSlash } from "../../../../src/native/openapi/paths/no-trailing-slash.ts"
import { pathSegmentCasing } from "../../../../src/native/openapi/paths/segment-casing.ts"
import { pathTemplateAmbiguous } from "../../../../src/native/openapi/paths/template-ambiguous.ts"
import { pathTemplateUnique } from "../../../../src/native/openapi/paths/template-unique.ts"
import { pathsDocument, swaggerDocument } from "../../../../src/native/openapi/support/operation.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"

const RULES = [pathTemplateUnique, pathTemplateAmbiguous, pathNoTrailingSlash, pathNoQuery, pathSegmentCasing]

describe("path rules", () => {
  it("behave as their examples say", async () => {
    for (const rule of RULES) await expectExamples(rule)
  })

  it("skip extensions and non-object paths, compare every pair", async () => {
    const doc = pathsDocument("  x-Ext/: {}\n  /{a}/b: {}\n  /a/{b}: {}\n  /a/c: {}\n  /a/{b}/c: {}\n")
    expect((await lintWith(pathTemplateAmbiguous, doc)).map((r) => r.message)).toEqual([
      'Path "/a/{b}" and "/{a}/b" can match the same request',
    ])
    expect(await lintWith(pathNoTrailingSlash, doc)).toEqual([])
    expect(await lintWith(pathNoQuery, swaggerDocument("  []\n"))).toEqual([])
    expect(await lintWith(pathTemplateUnique, doc)).toEqual([])
  })

  it("uses the configured casing and skips variables", async () => {
    const doc = pathsDocument("  /pet_store/{petId}/Toys: {}\n")
    expect((await lintWith(pathSegmentCasing, doc, { options: { casing: "snake" } })).map((r) => r.message)).toEqual([
      'Path segment "Toys" is not snake_case',
    ])
  })
})

describe("path-template-ambiguous without a leading slash", () => {
  it("splits keys without a leading slash the same way", async () => {
    const doc = pathsDocument("  a/{x}: {}\n  a/b: {}\n  /{y}/c: {}\n  /d/{z}: {}\n")
    expect((await lintWith(pathTemplateAmbiguous, doc)).map((result) => `${result.path}: ${result.message}`)).toEqual([
      'paths./d/{z}: Path "/d/{z}" and "/{y}/c" can match the same request',
      'paths./{y}/c: Path "/{y}/c" and "a/{x}" can match the same request',
    ])
  })
})
