// The loading of Redocly's package and of preset configurations, against a stand-in of the package: exports from the
// default export, a missing export named, settings of rules the package does not list left unclaimed, and errors
// of the configuration at the configuration that extends the presets.

import { describe, expect, it } from "vite-plus/test"
import { prepareTools, type ToolConfig } from "../../../src/vendors/index.ts"

const origin = "/p/aspec-lint.yaml"

const packageWith = (rules: unknown, created: unknown[] = []) => ({
  default: {
    BaseResolver: class {
      readonly kind = "resolver"
    },
    loadConfig: () => Promise.reject(new Error("not used")),
    createConfig: (config: unknown) => {
      created.push(config)
      return Promise.resolve({
        rules,
        resolvedConfig: {},
        forAlias: () => undefined,
        addProblemToIgnore: () => undefined,
      })
    },
    lintFromString: () => Promise.resolve([]),
    getLineColLocation: () => undefined,
  },
})

const io = (module: unknown) => ({
  importPackage: () => Promise.resolve(module),
  packageVersion: () => Promise.resolve("2.0.0"),
})

describe("redocly loading", () => {
  it("reads the package's default export and claims the settings of the rules it lists", async () => {
    const created: unknown[] = []
    const config: ToolConfig = {
      tool: "redocly",
      origin,
      extends: [
        { kind: "preset", name: "redocly:recommended", mode: "recommended" },
        { kind: "preset", name: "redocly:all", mode: "off" },
      ],
      rules: [
        { name: "info-contact", severity: "error", options: { x: 1 } },
        { name: "operation-summary", severity: "warn" },
      ],
    }
    const tools = await prepareTools(
      [config],
      io(packageWith({ oas3_0: { "info-contact": "warn" }, oas2: { "operation-summary": "warn" }, other: 1 }, created)),
    )
    expect([...(tools.tools[0]?.claimed ?? [])]).toEqual(["info-contact", "operation-summary"])
    expect(created.at(-1)).toEqual({
      extends: ["recommended"],
      rules: { "info-contact": { x: 1, severity: "error" }, "operation-summary": "warn" },
    })
  })

  it("lists no rules of a package without them, and needs no list without settings", async () => {
    const none = { tool: "redocly" as const, origin, rules: [{ name: "info-contact", severity: "warn" as const }] }
    await expect(prepareTools([none], io(packageWith(null)))).rejects.toThrow('sets "info-contact"')
    const bare: ToolConfig = { tool: "redocly", origin, rules: [] }
    expect((await prepareTools([bare], io(packageWith(null)))).tools).toHaveLength(1)
  })

  it("names a missing export and the configuration a preset configuration fails at", async () => {
    await expect(prepareTools([{ tool: "redocly", origin }], io({}))).rejects.toMatchObject({
      code: "internal",
      message: "the Redocly package has no export BaseResolver",
    })
    const failing = packageWith({})
    Reflect.set(failing.default, "createConfig", () => Promise.reject(new Error("bad configuration")))
    await expect(prepareTools([{ tool: "redocly", origin }], io(failing))).rejects.toThrow(
      `"${origin}" (redocly): bad configuration`,
    )
  })
})
