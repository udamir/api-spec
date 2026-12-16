import { describe, expect, it } from "vite-plus/test"
import {
  buildMapping,
  catalogProblems,
  MAPPING,
  tableProblems,
  type MappedRule,
  type ToolTable,
} from "../../../src/convert/mapping/index.ts"
import { TOOLS } from "../../../src/convert/mapping/tools.ts"
import { TABLES, TEST_MAPPING, presetOf } from "../support.ts"

const ids = (tool: Parameters<typeof TEST_MAPPING.members>[0], id: string, mode: "recommended" | "all") =>
  TEST_MAPPING.members(tool, presetOf(tool, id), mode).map((rule) => rule.id)

const table = (rules: readonly MappedRule[], presets: ToolTable["presets"] = []): ToolTable => ({ presets, rules })

describe("the mapping tables", () => {
  it("are well formed", () => {
    expect(tableProblems(MAPPING.tables)).toEqual([])
    for (const tool of TOOLS) expect(MAPPING.tables[tool].rules.length).toBeGreaterThan(0)
  })

  it("map node types of configurable rules to kinds", () => {
    expect(MAPPING.kindsOf("Operation")).toEqual(["oas:Operation", "asyncapi:Operation"])
    expect(MAPPING.kindsOf("toString")).toBeUndefined()
  })

  it("report shape problems", () => {
    expect(
      tableProblems({
        t: table(
          [
            { id: "a", native: [], fidelity: "same" },
            { id: "a", native: ["x"], fidelity: "none" },
            { id: "b", native: [1 as unknown as string], fidelity: "exact" as "same", presets: ["p#recommended", "q"] },
          ],
          [
            { id: "p", families: [] },
            { id: "r", families: [], members: "s" },
          ],
        ),
      }),
    ).toEqual([
      `t "a" has the fidelity "same" with 0 native ids`,
      `t "a" is listed twice`,
      `t "a" has the fidelity "none" with 1 native ids`,
      `t "b" has the fidelity "exact"`,
      `t "b" has native ids that are not strings`,
      `t "b" names the unknown preset "q"`,
      `t preset "r" takes the members of the unknown preset "s"`,
    ])
  })

  it("report native ids and options the catalog lacks", () => {
    const view = { optionsOf: (id: string) => (id === "type-name-pascal" ? ["other"] : id === "gone" ? undefined : []) }
    const mapping = buildMapping({ ...TABLES, buf: table([{ id: "X", native: ["gone"], fidelity: "same" }]) }, {})
    expect(catalogProblems(mapping, view, ["extra line"])).toEqual([
      "buf X → gone: no such native rule",
      "extra line",
      `graphql-eslint naming-convention → type-name-pascal: no native option "casing"`,
      `redocly tag-description → tag-description: no native option "minimum"`,
    ])
    expect(catalogProblems(mapping, { optionsOf: () => ["casing", "minimum"] })).toEqual([])
  })

  it("list a preset's members by mode", () => {
    expect(ids("spectral", "spectral:oas", "recommended")).toEqual(["operation-tags", "path-keys-no-trailing-slash"])
    expect(ids("spectral", "spectral:oas", "all")).toEqual([
      "operation-tags",
      "info-contact",
      "path-keys-no-trailing-slash",
    ])
    expect(ids("redocly", "recommended", "recommended")).toEqual(["operation-summary", "no-ambiguous-paths"])
    const standard = ["ENUM_PASCAL_CASE", "ENUM_ZERO_VALUE_SUFFIX", "FIELD_LOWER_SNAKE_CASE", "PACKAGE_NO_IMPORT_CYCLE"]
    expect(ids("buf", "DEFAULT", "all")).toEqual(standard)
    expect(ids("buf", "DEFAULT", "recommended")).toEqual(standard)
    expect(TEST_MAPPING.rule("buf", "NOPE")).toBeUndefined()
  })
})
