// Rules of `aspec-lint.yaml` defined in modules (`module:`): the module's definition of the rule's name as a tree rule,
// with the configuration's severity and options, each module imported once; errors at the definition.

import type { NativeRule, RuleDefinition } from "../../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import type { LoaderIO } from "../../../src/config/io.ts"
import { loadRuleset } from "../../../src/config/load.ts"

const A: RuleDefinition = {
  id: "a",
  severity: "warn",
  description: "A rule",
  documentationUrl: "https://example.com/a",
  options: { defaults: { max: 1, min: 0 } },
  kinds: ["Operation"],
  visit: () => undefined,
}
const B: RuleDefinition = { id: "b", severity: "error", locations: { keys: true }, visit: () => undefined }

interface Io {
  readonly io: Partial<LoaderIO>
  readonly imported: string[]
}

const io = (config: string, modules: Readonly<Record<string, unknown>>): Io => {
  const imported: string[] = []
  return {
    imported,
    io: {
      readFile: (file) => (file === "/w/aspec-lint.yaml" ? Promise.resolve(config) : Promise.reject(new Error(file))),
      importModule: (file) => {
        imported.push(file)
        return file in modules ? Promise.resolve(modules[file]) : Promise.reject(new Error(`Cannot find ${file}`))
      },
    },
  }
}

const load = async (config: string, modules: Readonly<Record<string, unknown>>) => {
  const setup = io(config, modules)
  const loaded = await loadRuleset("/w/aspec-lint.yaml", { io: setup.io })
  return { rules: loaded.ruleset.rules as Readonly<Record<string, NativeRule>>, imported: setup.imported }
}

const errorsOf = async (config: string, modules: Readonly<Record<string, unknown>>): Promise<string[]> => {
  try {
    await load(config, modules)
    return []
  } catch (error) {
    return (error as AggregateError).errors.map((item: Error) => item.message)
  }
}

const rule = (id: string, scope: Partial<RuleDefinition>): RuleDefinition => ({ id, severity: "warn", ...scope })

describe("rule modules", () => {
  it("enables a module's rule by name as a tree rule, the module imported once", async () => {
    const { rules, imported } = await load(
      "rules:\n  a: { module: ./rules.ts, options: { max: 3 } }\n  b: { module: ./rules.ts, severity: hint }\n  c: { on: Operation, then: { field: summary, truthy: true } }\n",
      { "/w/rules.ts": [A, B, "not a rule", { id: 1 }] },
    )
    expect(imported).toEqual(["/w/rules.ts"])
    expect(rules["a"]).toMatchObject({
      type: "native",
      name: "a",
      description: "A rule",
      message: "{{error}}",
      severity: 1,
      documentationUrl: "https://example.com/a",
      options: { max: 3, min: 0 },
      route: "tree",
      tree: A,
    })
    expect(rules["a"]?.enabled).toBeUndefined()
    expect(rules["c"]?.tree).toBeUndefined()
    expect(rules["b"]).toMatchObject({
      severity: 3,
      description: null,
      documentationUrl: null,
      locations: { keys: true },
    })
  })

  it("takes a module that exports one definition; off disables the rule, keeping its severity", async () => {
    const { rules } = await load("rules:\n  b: { module: ./b.ts, severity: off }\n", { "/w/b.ts": B })
    expect(rules["b"]).toMatchObject({ severity: 0, enabled: false, options: {} })
  })

  it("gives a rule the formats of its versions (OpenAPI 3 as oas3) or of its families, else any format", async () => {
    const { rules } = await load(
      "rules:\n" + ["v", "w", "x", "f", "g", "n"].map((id) => `  ${id}: { module: ./r.ts }\n`).join(""),
      {
        "/w/r.ts": [
          rule("v", { versions: ["oas3_0", "oas3_1", "oas3_2", "async2", "arazzo1"] }),
          rule("w", { versions: ["oas3_1", "async3", "oas2"] }),
          rule("x", { versions: ["graphapi"] }),
          rule("f", { families: ["openapi"] }),
          rule("g", { families: ["overlay"] }),
          rule("n", {}),
        ],
      },
    )
    const names = (id: string): unknown => rules[id]?.formats?.map((format) => format.displayName) ?? null
    expect(names("v")).toEqual(["OpenAPI 3.x", "AsyncAPI 2.x", "Arazzo 1.0.x"])
    expect(names("w")).toEqual(["OpenAPI 3.1.x", "AsyncAPI 3.x", "OpenAPI 2.0 (Swagger)"])
    expect(names("x")).toBeNull()
    expect(names("f")).toEqual(["OpenAPI 2.0 (Swagger)", "OpenAPI 3.x"])
    expect(names("g")).toBeNull()
    expect(names("n")).toBeNull()
  })

  it("reports a module that does not load, or has no rule of the name, at the definition", async () => {
    expect(await errorsOf("rules:\n  a: { module: ./missing.ts }\n", {})).toEqual([
      expect.stringContaining("rule module ./missing.ts: Cannot find /w/missing.ts"),
    ])
    expect(await errorsOf("rules:\n  c: { module: ./rules.ts }\n", { "/w/rules.ts": [A] })).toEqual([
      expect.stringContaining('rule module ./rules.ts: it defines no rule "c"'),
    ])
    expect(await errorsOf("rules:\n  a: { module: ./rules.ts, extra: 1 }\n", { "/w/rules.ts": [A] })).not.toEqual([])
  })
})
