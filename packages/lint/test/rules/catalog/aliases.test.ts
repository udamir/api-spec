import { describe, expect, it } from "vite-plus/test"
import { fixtureCatalog } from "../catalog-fixture.ts"
import { aliasTable, dialectOfFile, resolveRuleId } from "../../../src/rules/catalog/aliases.ts"

const catalog = fixtureCatalog()
const rules = (resolution: ReturnType<typeof resolveRuleId>) => resolution?.targets.map((target) => target.rule.id)

describe("aliasTable", () => {
  it("maps each vendor id to its aliases, once per catalog", () => {
    const spectral = aliasTable(catalog, "spectral")
    expect(aliasTable(catalog, "spectral")).toBe(spectral)
    expect(spectral.get("path-params")?.map((ref) => ref.rule.id)).toEqual(["path-params", "no-identical-paths"])
    expect(aliasTable(catalog, "buf").get("FIELD_LOWER_SNAKE_CASE")?.[0]?.rule.id).toBe(
      "protoapi-field-lower-snake-case",
    )
  })
})

describe("resolveRuleId", () => {
  it("resolves a vendor file's ids through its vendor's tables only", () => {
    const spectral = resolveRuleId(catalog, "spectral", "tag-description")
    expect(spectral).toMatchObject({ id: "tag-description", vendor: "spectral", note: null })
    expect(spectral?.targets[0]?.alias?.versions).toEqual(["oas2", "oas3_0", "oas3_1", "oas3_2"])
    expect(resolveRuleId(catalog, "redocly", "tag-description")?.vendor).toBe("redocly")
    expect(rules(resolveRuleId(catalog, "spectral", "path-params"))).toEqual(["path-params", "no-identical-paths"])
    expect(resolveRuleId(catalog, "redocly", "path-params")).toBeUndefined()
    expect(resolveRuleId(catalog, "buf", "FIELD_LOWER_SNAKE_CASE")?.vendor).toBe("buf")
    expect(resolveRuleId(catalog, "vacuum", "owasp-rule")?.vendor).toBe("vacuum")
    expect(resolveRuleId(catalog, "api-linter", "core::0140::lower-snake")).toBeUndefined()
  })

  it("resolves native ids: canonical first, then a vendor id every vendor means the same by", () => {
    expect(resolveRuleId(catalog, "native", "tag-description")).toMatchObject({ vendor: null, note: null })
    expect(resolveRuleId(catalog, "native", "tag-description")?.targets[0]?.alias).toBeNull()
    expect(resolveRuleId(catalog, "native", "asyncapi-tag-description")?.vendor).toBe("spectral")
    expect(rules(resolveRuleId(catalog, "native", "no-identical-paths"))).toEqual(["no-identical-paths"])
    expect(resolveRuleId(catalog, "native", "custom")).toBeUndefined()
  })

  it("notes a canonical id that a vendor uses for more rules", () => {
    expect(resolveRuleId(catalog, "native", "path-params")?.note).toBe(
      `"path-params" is the canonical rule here; spectral's "path-params" also covers no-identical-paths`,
    )
  })

  it("rejects a native id vendors use for different rules", () => {
    expect(() => resolveRuleId(catalog, "native", "dup")).toThrow(
      'Rule "dup" is ambiguous (spectral: spectral-only; vacuum: path-params): write the canonical id of the rule you mean',
    )
  })
})

describe("dialectOfFile", () => {
  it("knows the configuration files with discovery", () => {
    expect(dialectOfFile("/repo/.spectral.yaml")).toBe("spectral")
    expect(dialectOfFile("C:\\repo\\.spectral.mts")).toBe("spectral")
    expect(dialectOfFile("redocly.yaml")).toBe("redocly")
    expect(dialectOfFile("a/.redocly.lint-ignore.yaml")).toBe("redocly")
    expect(dialectOfFile("proto/buf.work.yaml")).toBe("buf")
    expect(dialectOfFile("fast-lint.yml")).toBe("native")
    expect(dialectOfFile("vacuum-ruleset.yaml")).toBeUndefined()
  })
})
