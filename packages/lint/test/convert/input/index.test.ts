import { join } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import { convertFile, discoverFiles, relativePath } from "../../../src/convert/input/index.ts"
import { CWD, testContext } from "../support.ts"

const SPECTRAL = [
  "extends: spectral:oas",
  "rules:",
  "  operation-tags: error",
  "  custom:",
  "    given: $.info",
  "    severity: error",
  "    then: { function: mine }",
  "  custom-off:",
  "    given: $.info",
  "    severity: off",
  "    then: { function: mine }",
].join("\n")

describe("input", () => {
  it("makes paths relative with `/`", () => {
    expect(relativePath("/a", "/a/b/c.yaml")).toBe("b/c.yaml")
  })

  it("discovers the configuration files of a directory in order", async () => {
    const context = testContext({ "buf.yaml": "", ".spectral.yaml": "", "other.yaml": "" })
    await expect(discoverFiles(context)).resolves.toEqual([join(CWD, ".spectral.yaml"), join(CWD, "buf.yaml")])
    await expect(discoverFiles(testContext())).rejects.toMatchObject({ code: "ruleset-not-found" })
    await expect(discoverFiles(context, "buf")).resolves.toEqual([join(CWD, "buf.yaml")])
    await expect(discoverFiles(context, "redocly")).rejects.toMatchObject({
      code: "ruleset-not-found",
      message: `No redocly configuration to convert found in ${CWD}`,
    })
  })

  it("discovers the names the linter discovers, one file per kind", async () => {
    const context = testContext({ "spectral.yaml": "", ".spectral.json": "", ".redocly.yaml": "", "redocly.yaml": "" })
    await expect(discoverFiles(context)).resolves.toEqual([join(CWD, ".spectral.json"), join(CWD, "redocly.yaml")])
  })

  it("converts a JavaScript ruleset's data, reporting its custom functions as unconvertible", async () => {
    const file = join(import.meta.dirname, "..", "fixtures", "read", "ruleset.mjs")
    const draft = await convertFile(testContext(), file, "drop")
    const outcomes = Object.fromEntries(draft.entries.map((entry) => [entry.id, [entry.outcome, entry.reason]]))
    expect(outcomes).toMatchObject({
      "spectral:oas": ["catalog", undefined],
      "shared-title": ["declarative", undefined],
      "info-title": ["approximate", "unsupported-option"],
      "title-custom": ["unconvertible", "custom-function"],
      "anonymous-custom": ["unconvertible", "custom-function"],
      "operation-tags": ["catalog", undefined],
    })
    expect(draft.entries.find((entry) => entry.id === "title-custom")?.note).toBe('the function "custom:checkTitle"')
    expect(draft.rules.get("info-title")).toMatchObject({ formats: ["oas2"] })
  })

  it("reads a file as the configuration of the tool given", async () => {
    const context = testContext({ "rules.yaml": "rules:\n  operation-summary: warn" })
    expect((await convertFile(context, "rules.yaml", "drop")).tool).toBe("spectral")
    const redocly = await convertFile(context, "rules.yaml", "drop", "redocly")
    expect(redocly.tool).toBe("redocly")
    expect(redocly.settings.get("operation-summary")).toEqual({ severity: "warn" })
  })

  it("converts a ruleset, and keeps its unconverted rules running with `keep: import`", async () => {
    const context = testContext({ ".spectral.yaml": SPECTRAL })
    const dropped = await convertFile(context, ".spectral.yaml", "drop")
    expect(dropped.extends).toEqual([])
    expect(dropped.entries.filter((entry) => entry.outcome === "imported")).toEqual([])
    const kept = await convertFile(context, join(CWD, ".spectral.yaml"), "import")
    expect(kept.extends).toEqual([[".spectral.yaml", "off"]])
    expect(kept.toolSettings).toEqual(
      new Map([
        ["custom", "error"],
        ["path-keys-no-trailing-slash", "on"],
      ]),
    )
    expect(kept.entries.filter((entry) => entry.outcome === "imported").map((entry) => entry.id)).toEqual([
      "path-keys-no-trailing-slash",
      "custom",
    ])
    expect(kept.entries.find((entry) => entry.id === "custom-off")?.outcome).toBe("unconvertible")
    const explicit = testContext({ ".spectral.yaml": `${SPECTRAL}\n  path-keys-no-trailing-slash: error` })
    const set = await convertFile(explicit, ".spectral.yaml", "import")
    expect(set.toolSettings.get("path-keys-no-trailing-slash")).toBe("error")
    const clean = await convertFile(testContext({ "r.yaml": "rules:\n  operation-tags: error" }), "r.yaml", "import")
    expect(clean.extends).toEqual([])
  })

  it("converts the other shapes, importing a file with unconverted rules with `keep: import`", async () => {
    const context = testContext({
      "redocly.yaml": "extends: []\nrules:\n  no-ambiguous-paths: error\n  operation-summary: warn",
      "clean/redocly.yaml": "extends: []\nrules:\n  operation-summary: warn",
      "buf.yaml": "version: v2\nlint:\n  use: [STANDARD]",
    })
    const imported = await convertFile(context, "redocly.yaml", "import")
    expect(imported.imports).toEqual([
      { file: "redocly.yaml", dialect: "redocly", rules: { "operation-summary": "off" } },
    ])
    expect(imported.entries.map((entry) => entry.outcome)).toEqual(["imported", "catalog"])
    expect((await convertFile(context, "redocly.yaml", "drop")).imports).toEqual([])
    expect((await convertFile(context, "clean/redocly.yaml", "import")).imports).toEqual([])
    const module = await convertFile(context, "buf.yaml", "import")
    expect(module.imports).toEqual([
      {
        file: "buf.yaml",
        dialect: "buf",
        rules: { ENUM_PASCAL_CASE: "off", ENUM_ZERO_VALUE_SUFFIX: "off", FIELD_LOWER_SNAKE_CASE: "off" },
      },
    ])
    expect(module.entries.find((entry) => entry.id === "PACKAGE_NO_IMPORT_CYCLE")?.outcome).toBe("imported")
    const unconverted = testContext({ "redocly.yaml": "extends: []\nrules:\n  no-ambiguous-paths: error" })
    expect((await convertFile(unconverted, "redocly.yaml", "import")).imports).toEqual([
      { file: "redocly.yaml", dialect: "redocly" },
    ])
    const plugin = await convertFile(
      context,
      join(import.meta.dirname, "..", "fixtures", "read", "eslint.config.mjs"),
      "import",
    )
    expect(plugin.settings.get("description-present")).toEqual({ severity: "warn" })
  })
})
