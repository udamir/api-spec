/* oxlint-disable unicorn/no-thenable -- Spectral rules name their checks `then` */
import { join } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import { parseData, readData, readSource, shapeOfData } from "../../../src/convert/input/read.ts"
import { CWD, testContext } from "../support.ts"

const FIXTURES = join(import.meta.dirname, "..", "fixtures", "read")

describe("reading configuration files", () => {
  it("parses YAML and JSON, rejecting what does not parse or read", async () => {
    expect(parseData("a: 1", "x.yaml")).toEqual({ a: 1 })
    expect(() => parseData("a: [", "x.yaml")).toThrow(/x\.yaml cannot be read/)
    const context = testContext({ "a.json": `{"rules": {}}` })
    await expect(readData(context, join(CWD, "a.json"))).resolves.toEqual({ rules: {} })
    await expect(readData(context, join(CWD, "b.json"))).rejects.toMatchObject({ code: "ruleset-not-found" })
  })

  it("tells the shape of a data file by its members", () => {
    expect(shapeOfData({ version: "v2", lint: { use: [] } })).toBe("module")
    expect(shapeOfData({ lint: {}, rules: {} })).toBe("rulesets")
    expect(shapeOfData({ rules: { "rule/x": {} } })).toBe("assertions")
    expect(shapeOfData({ extends: ["recommended"] })).toBe("assertions")
    expect(shapeOfData({ extends: [["recommended", "all"]] })).toBe("assertions")
    expect(shapeOfData({ apis: {} })).toBe("assertions")
    expect(shapeOfData({ extends: "spectral:oas", rules: { a: "off" } })).toBe("rulesets")
    expect(shapeOfData({ extends: [["spectral:oas", "recommended"]], rules: {} })).toBe("rulesets")
    expect(shapeOfData(null)).toBe("rulesets")
  })

  it("reads data files by name, else by members", async () => {
    const context = testContext({
      "redocly.yaml": "rules: {}",
      "buf.yaml": "version: v2",
      "custom.yaml": "rules: {}",
      "other.yaml": "apis: {}",
      ".eslintrc": `{"rules": {}}`,
    })
    await expect(readSource(context, join(CWD, "redocly.yaml"))).resolves.toMatchObject({ tool: "redocly" })
    await expect(readSource(context, join(CWD, "buf.yaml"))).resolves.toMatchObject({ tool: "buf" })
    await expect(readSource(context, join(CWD, "custom.yaml"))).resolves.toMatchObject({ tool: "spectral" })
    await expect(readSource(context, join(CWD, "other.yaml"))).resolves.toMatchObject({ tool: "redocly" })
    await expect(readSource(context, join(CWD, ".eslintrc"))).resolves.toMatchObject({
      tool: "graphql-eslint",
      data: { rules: {} },
    })
  })

  it("imports a JavaScript lint configuration (its default export, else its exports)", async () => {
    const context = testContext()
    await expect(readSource(context, join(FIXTURES, "eslint.config.mjs"))).resolves.toMatchObject({
      tool: "graphql-eslint",
      data: [{ rules: { "@graphql-eslint/require-description": "warn" } }],
    })
    await expect(readSource(context, join(FIXTURES, ".eslintrc.js"))).resolves.toMatchObject({
      data: { rules: { "@graphql-eslint/require-description": "error" } },
    })
  })

  it("reads a JavaScript ruleset through the runners' loader: presets, core functions and formats by name", async () => {
    const file = join(FIXTURES, "ruleset.mjs")
    const source = await readSource(testContext(), file)
    expect(source).toMatchObject({ path: file, tool: "spectral" })
    expect(source.data).toEqual({
      extends: [
        ["spectral:oas", "recommended"],
        { rules: { "shared-title": { given: "$.info", then: { field: "title", function: "truthy" } } } },
      ],
      formats: ["oas2", "custom:isCustom"],
      rules: {
        "info-title": { given: "$.info", severity: "error", then: { field: "title", function: "truthy" } },
        "info-version": {
          given: "$.info",
          then: { field: "version", function: "pattern", functionOptions: { match: "/^1/" } },
        },
        "title-custom": { given: "$.info", then: { function: "custom:checkTitle" } },
        "anonymous-custom": { given: "$.info", then: [{ function: "custom:anonymous" }] },
        "operation-tags": "off",
      },
    })
  })

  it("reads a file as the configuration of the tool given, refusing code for a tool of data files", async () => {
    const context = testContext({ "rules.yaml": "apis: {}" })
    await expect(readSource(context, join(CWD, "rules.yaml"), "spectral")).resolves.toMatchObject({ tool: "spectral" })
    await expect(readSource(context, join(FIXTURES, "ruleset.mjs"), "redocly")).rejects.toMatchObject({
      code: "unsupported-input",
    })
  })
})
