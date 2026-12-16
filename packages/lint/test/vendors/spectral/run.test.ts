import { describe, expect, it } from "vite-plus/test"
import { AspecLintError } from "../../../src/core/index.ts"
import { prepareTools, type ToolConfig } from "../../../src/vendors/index.ts"
import { fixture, inputOf, installed, notFound } from "../support.ts"

const present = installed(
  "@stoplight/spectral-core",
  "@stoplight/spectral-parsers",
  "@stoplight/spectral-ref-resolver",
  "@stoplight/spectral-ruleset-bundler/with-loader",
  "@stoplight/spectral-rulesets",
)

const fileConfig = (file: string): ToolConfig => ({ tool: "spectral", origin: file, file })

describe.skipIf(!present)("spectral runner", () => {
  it("loads a ruleset file with extends and a custom function, and maps the results", async () => {
    const config = fixture("spectral", ".spectral.yaml")
    const tools = await prepareTools([fileConfig(config)])
    const results = await tools.lint(inputOf(fixture("spectral", "api.yaml")))
    expect(results).toEqual([
      {
        code: "info-contact",
        documentationUrl: "https://meta.stoplight.io/docs/spectral/docs/reference/openapi-rules.md#info-contact",
        message: 'Info object must have "contact" object.',
        path: ["info"],
        severity: 1,
        source: fixture("spectral", "api.yaml"),
        range: { start: { line: 1, character: 5 }, end: { line: 3, character: 14 } },
        tool: "spectral",
      },
      {
        code: "info-owner",
        message: "info has no x-owner",
        path: ["info"],
        severity: 0,
        source: fixture("spectral", "api.yaml"),
        range: { start: { line: 1, character: 5 }, end: { line: 3, character: 14 } },
        tool: "spectral",
      },
    ])
    const [tool] = tools.tools
    expect(tool?.files).toEqual([
      config,
      fixture("spectral", "functions", "explodes.js"),
      fixture("spectral", "functions", "hasOwner.js"),
    ])
    expect(Object.keys(tool?.versions ?? {})).toContain("@stoplight/spectral-core")
    expect(tool?.accepts("data")).toBe(true)
    expect(tool?.accepts("graphql")).toBe(false)
  })

  it("extends a preset by its alias with a mode and settings of its rules", async () => {
    const tools = await prepareTools([
      {
        tool: "spectral",
        origin: fixture("spectral", "aspec-lint.yaml"),
        extends: [
          { kind: "preset", name: "spectral:oas", mode: "recommended" },
          { kind: "file", file: fixture("spectral", "plain.spectral.yaml"), mode: "all" },
        ],
        rules: [
          { name: "info-contact", severity: "off" },
          { name: "info-description", severity: "error" },
        ],
      },
    ])
    const results = await tools.lint(inputOf(fixture("spectral", "api.yaml")))
    const codes = results.map((result) => `${result.code} ${String(result.severity)}`)
    expect(codes).toContain("info-description 0")
    expect(codes).toContain("info-owner 0")
    expect(codes).not.toContain("info-contact 1")
    expect([...(tools.tools[0]?.claimed ?? [])].sort()).toEqual(["info-contact", "info-description"])
  })

  it("runs no rules for a configuration that extends nothing", async () => {
    const tools = await prepareTools([{ tool: "spectral", origin: fixture("spectral", "aspec-lint.yaml") }])
    expect(await tools.lint(inputOf(fixture("spectral", "api.yaml")))).toEqual([])
  })

  it("rejects a setting no extended rule defines", async () => {
    const origin = fixture("spectral", "aspec-lint.yaml")
    await expect(
      prepareTools([
        {
          tool: "spectral",
          origin,
          extends: [{ kind: "preset", name: "spectral:oas", mode: "recommended" }],
          rules: [{ name: "no-such-rule", severity: "error" }],
        },
      ]),
    ).rejects.toThrow(`"${origin}" sets "no-such-rule", which no rule of the configuration defines`)
  })

  it("rejects an unknown preset", async () => {
    await expect(
      prepareTools([
        { tool: "spectral", origin: "x.yaml", extends: [{ kind: "preset", name: "spectral:nope", mode: "all" }] },
      ]),
    ).rejects.toThrow("Unknown Spectral ruleset spectral:nope")
  })

  it("refuses remote rulesets and remote documents", async () => {
    await expect(prepareTools([fileConfig(fixture("spectral", "remote.spectral.yaml"))])).rejects.toMatchObject({
      code: "ruleset-invalid",
    })
    const tools = await prepareTools([fileConfig(fixture("spectral", "plain.spectral.yaml"))])
    const results = await tools.lint(inputOf(fixture("spectral", "remote-ref.yaml")))
    expect(results.map((result) => [result.code, result.message])).toEqual([
      ["invalid-ref", "remote documents are not read"],
    ])
  })

  it("lints text without a path and JSON documents", async () => {
    const tools = await prepareTools([fileConfig(fixture("spectral", "plain.spectral.yaml"))])
    const results = await tools.lint({ ...inputOf(fixture("spectral", "api.yaml")), path: null })
    expect(results.map((result) => [result.code, result.source])).toEqual([["info-owner", undefined]])
    const json = await tools.lint(inputOf(fixture("spectral", "explode.json")))
    expect(json).toEqual([])
  })

  it("turns a function that throws into one tool-error result", async () => {
    const tools = await prepareTools([fileConfig(fixture("spectral", ".spectral.yaml"))])
    const results = await tools.lint(inputOf(fixture("spectral", "explode.json")))
    expect(results.filter((result) => result.code === "tool-error")).toEqual([
      expect.objectContaining({ severity: 0, tool: "spectral", source: fixture("spectral", "explode.json") }),
    ])
  })

  it("runs a vacuum ruleset's own rules and refuses vacuum's rule sets", async () => {
    const tools = await prepareTools([fileConfig(fixture("vacuum", "vacuum-ruleset.yaml"))])
    const results = await tools.lint(inputOf(fixture("spectral", "api.yaml")))
    expect(results.map((result) => result.code)).toEqual(["info-description-required"])
    await expect(prepareTools([fileConfig(fixture("vacuum", "vacuum-builtin.yaml"))])).rejects.toThrow(
      "vacuum's built-in rule sets are not supported",
    )
  })

  it("drops vacuum's rule sets of a ruleset extended with its rules off, so the rules turned on run", async () => {
    const origin = fixture("aspec-lint.yaml")
    const extended = (file: string): ToolConfig => ({
      tool: "spectral",
      origin,
      extends: [{ kind: "file", file, mode: "off" }],
      rules: [
        { name: "info-description-required", severity: "warn" },
        { name: "info-contact", severity: "error" },
      ],
    })
    const kept = await prepareTools([extended(fixture("vacuum", "vacuum-kept.yaml"))])
    const results = await kept.lint(inputOf(fixture("spectral", "api.yaml")))
    expect(results.map((result) => [result.code, result.severity])).toEqual([
      ["info-contact", 0],
      ["info-description-required", 1],
    ])
    const builtin = await prepareTools([
      {
        tool: "spectral",
        origin,
        extends: [{ kind: "file", file: fixture("vacuum", "vacuum-builtin.yaml"), mode: "off" }],
      },
    ])
    expect(await builtin.lint(inputOf(fixture("spectral", "api.yaml")))).toEqual([])
    await expect(
      prepareTools([
        {
          tool: "spectral",
          origin,
          extends: [{ kind: "file", file: fixture("vacuum", "vacuum-kept.yaml"), mode: "recommended" }],
        },
      ]),
    ).rejects.toThrow("vacuum's built-in rule sets are not supported")
  })

  it("extends every ruleset a module extends off when the module is extended off", async () => {
    const tools = await prepareTools([
      {
        tool: "spectral",
        origin: fixture("aspec-lint.yaml"),
        extends: [{ kind: "file", file: fixture("spectral", "kept.spectral.mjs"), mode: "off" }],
        rules: [{ name: "own-description", severity: "warn" }],
      },
    ])
    const results = await tools.lint(inputOf(fixture("spectral", "api.yaml")))
    expect(results.map((result) => [result.code, result.severity])).toEqual([["own-description", 1]])
  })

  it("keeps a vacuum ruleset's settings of extended rules and reads its functions directory", async () => {
    const config = fixture("vacuum", "vacuum-mixed.yaml")
    const tools = await prepareTools([fileConfig(config)])
    const results = await tools.lint(inputOf(fixture("spectral", "api.yaml")))
    expect(results.map((result) => [result.code, result.severity])).toEqual([["info-contact", 1]])
    expect(tools.tools[0]?.files).toEqual([config])
  })

  it("loads a JavaScript ruleset module and rejects a ruleset that is not an object", async () => {
    const tools = await prepareTools([fileConfig(fixture("spectral", "module.spectral.mjs"))])
    const results = await tools.lint(inputOf(fixture("spectral", "api.yaml")))
    expect(results.map((result) => result.code)).toEqual(["own-info"])
    await expect(prepareTools([fileConfig(fixture("spectral", "array.spectral.json"))])).rejects.toThrow()
  })

  it("takes the packages' exports from their default export, and names an export that is missing", async () => {
    const wrapped = await prepareTools([fileConfig(fixture("spectral", "plain.spectral.yaml"))], {
      importPackage: async (specifier) => ({ default: await import(specifier) }),
    })
    expect(wrapped.tools).toHaveLength(1)
    await expect(
      prepareTools([fileConfig(fixture("spectral", "plain.spectral.yaml"))], {
        importPackage: (specifier) => (specifier.endsWith("core") ? Promise.resolve({}) : import(specifier)),
      }),
    ).rejects.toMatchObject({ code: "internal", message: "the Spectral package has no export Spectral" })
  })

  it("fails with vendor-missing naming the packages that are not installed", async () => {
    const config = fixture("spectral", ".spectral.yaml")
    const error: unknown = await prepareTools([fileConfig(config)], {
      importPackage: (specifier) =>
        specifier.includes("bundler") || specifier.endsWith("rulesets")
          ? Promise.reject(notFound(specifier))
          : import(specifier),
    }).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(AspecLintError)
    expect(error).toMatchObject({
      code: "vendor-missing",
      message: `"${config}" uses spectral rules: install @stoplight/spectral-ruleset-bundler @stoplight/spectral-rulesets (pnpm add -D @stoplight/spectral-ruleset-bundler @stoplight/spectral-rulesets)`,
    })
  })

  it("passes on import errors other than a missing package", async () => {
    await expect(
      prepareTools([fileConfig(fixture("spectral", ".spectral.yaml"))], {
        importPackage: () => Promise.reject(new Error("broken install")),
      }),
    ).rejects.toThrow("broken install")
  })
})
