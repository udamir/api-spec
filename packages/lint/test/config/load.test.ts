/* oxlint-disable unicorn/no-thenable -- Spectral rule definitions have a `then` member */
import type { Format, Ruleset, SpectralRule } from "../../src/core/index.ts"
import { coreFunctions } from "../../src/rules/functions.ts"
import { oas3, oas3_1 } from "../../src/model/index.ts"
import { describe, expect, it } from "vite-plus/test"
import type { LoaderIO } from "../../src/config/io.ts"
import { loadRuleset, type LoadOptions } from "../../src/config/load.ts"

const custom = Object.assign(() => [{ message: "custom" }], {})
const otherCustom = Object.assign(() => undefined, {})

/** A file system and module system in memory. */
const memory = (
  files: Readonly<Record<string, string>>,
  modules: Readonly<Record<string, unknown>> = {},
): Partial<LoaderIO> => ({
  readFile: (file) => {
    const text = files[file]
    return text === undefined
      ? Promise.reject(new Error(`ENOENT: no such file or directory, open '${file}'`))
      : Promise.resolve(text)
  },
  importModule: (file) => {
    if (!(file in modules)) {
      const error = Object.assign(new Error(`Cannot find module '${file}'`), { code: "MODULE_NOT_FOUND" })
      return Promise.reject(error)
    }
    return Promise.resolve(modules[file])
  },
  resolvePackage: (specifier, directory) =>
    specifier === "my-rules" ? `${directory}/node_modules/my-rules/index.yaml` : undefined,
  fetchText: (url) =>
    url.endsWith(".js")
      ? Promise.resolve({ text: "", contentType: "application/javascript" })
      : url.endsWith("/yaml-endpoint")
        ? Promise.resolve({
            text: "rules:\n  remote:\n    given: $\n    then:\n      function: truthy\n",
            contentType: "application/yaml",
          })
        : url.endsWith("/broken")
          ? Promise.reject(new Error("network"))
          : Promise.resolve({
              text: "rules:\n  remote:\n    given: $\n    then:\n      function: truthy\n",
              contentType: null,
            }),
})

const builtin: Ruleset = {
  rules: {
    "info-contact": {
      type: "spectral",
      name: "info-contact",
      description: null,
      message: null,
      severity: 1,
      recommended: true,
      formats: [oas3],
      documentationUrl: null,
      given: [{ formats: null, expressions: ["$.info"] }],
      // oxlint-disable-next-line unicorn/no-thenable -- the IR's `then`
      then: [{ field: "contact", function: coreFunctions["truthy"] ?? custom, functionName: "truthy" }],
      resolved: true,
    },
  },
  formats: [oas3],
  parserOptions: { duplicateKeys: 0, incompatibleValues: 0 },
  locationOverrides: [],
}

const load = (
  file: string,
  files: Readonly<Record<string, string>>,
  options: LoadOptions & { modules?: Record<string, unknown> } = {},
) => loadRuleset(file, { builtins: { "spectral:oas": builtin }, ...options, io: memory(files, options.modules) })

const rule = (ruleset: Ruleset, name: string): SpectralRule => ruleset.rules[name] as SpectralRule

describe("loadRuleset: YAML and JSON rulesets (spectral-ruleset-migrator)", () => {
  it("resolves extends of every kind, functions, formats and except", async () => {
    const loaded = await load(
      "/r/ruleset.yaml",
      {
        "/r/ruleset.yaml": [
          "extends:",
          "  - spectral:oas",
          "  - [./base.json, all]",
          "  - [my-rules, off, ignored]",
          "  - ./js-ruleset.js",
          "formats: [oas3.1]",
          "functionsDir: lib",
          "functions: [custom, truthy]",
          "aliases:",
          "  S:",
          "    targets:",
          "      - formats: [oas3]",
          "        given: [$.s]",
          "      - given: [$.x]",
          "  P: [$.p]",
          "except:",
          "  'doc.yaml#/info': [own]",
          "  'other.yaml': [own]",
          "overrides:",
          "  - files: [a.yaml]",
          "    formats: [oas3]",
          "    extends: [./base.json]",
          "    rules:",
          "      own: { given: $, then: { function: custom } }",
          "rules:",
          "  operation-2xx-response: error",
          "  oas3-unused-components-schema: off",
          "  oas3-unused-components: warn",
          "  oas2-valid-parameter-example: { given: $, then: { function: custom } }",
          "  own: { given: '#P', formats: [oas3], then: [{ function: custom }, { function: truthy }, { field: x }, 1] }",
          "  missing-fn: { given: $, then: { function: nope } }",
          "  info-contact: hint",
        ].join("\n"),
        "/r/base.json": '{"rules": {"base-rule": {"given": "$", "then": {"function": "falsy"}}}}',
        "/r/node_modules/my-rules/index.yaml": "rules:\n  pkg-rule:\n    given: $\n    then:\n      function: truthy\n",
      },
      {
        modules: {
          "/r/lib/custom.js": custom,
          "/r/lib/truthy.js": otherCustom,
          "/r/js-ruleset.js": { rules: { "js-rule": { given: "$", then: { function: custom } } } },
        },
      },
    ).catch((error: unknown) => error)
    expect(loaded).toBeInstanceOf(AggregateError)
    const errors = (loaded as AggregateError).errors as { code: string; path: string[] }[]
    expect(errors.map((error) => [error.code, error.path.join("/")])).toEqual([
      ["undefined-function", "rules/own/then/2/function"],
      ["invalid-rule-definition", "rules/own/then/3"],
      ["undefined-function", "rules/missing-fn/then/function"],
    ])
  })

  it("loads a complete ruleset and compiles it", async () => {
    const loaded = await load(
      "/r/ruleset.yaml",
      {
        "/r/ruleset.yaml": [
          "extends: [[spectral:oas, off], ./base.yml]",
          "functions: [custom]",
          "except: { '#/info': [own] }",
          "rules:",
          "  own: { given: $, formats: [oas3.1], then: { function: custom } }",
          "  info-contact: error",
        ].join("\n"),
        "/r/base.yml": "rules:\n  base-rule:\n    given: $\n    then:\n      function: falsy\n",
      },
      { modules: { "/r/functions/custom.js": custom } },
    )
    expect(Object.keys(loaded.ruleset.rules)).toEqual(["info-contact", "base-rule", "own"])
    expect(rule(loaded.ruleset, "own").then[0]?.function).toBe(custom)
    expect(rule(loaded.ruleset, "own").formats).toEqual([oas3_1] as Format[])
    expect(rule(loaded.ruleset, "info-contact")).toMatchObject({ severity: 0, enabled: true })
    expect(loaded.files).toEqual(["/r/ruleset.yaml", "/r/functions/custom.js", "/r/base.yml"])
    expect(loaded.forSource("/r/doc.yaml").locationOverrides).toHaveLength(1)
  })
})

describe("loadRuleset: the migrator's corners", () => {
  it("keeps the more severe severity of renamed rules", async () => {
    const severities = await load("/r.yaml", {
      "/r.yaml": [
        "extends: ./base.yaml",
        "rules:",
        "  operation-2xx-response: error",
        "  operation-default-response: hint",
        "  oas3-unused-components-schema: hint",
        "  oas3-unused-components: error",
        "  oas2-valid-parameter-example: warn",
        "  oas2-valid-schema-example: off",
        "  oas2-valid-response-example: error",
        "  oas2-valid-media-example: true",
        "  oas3-valid-oas-parameter-example: info",
      ].join("\n"),
      "/base.yaml": [
        "rules:",
        ...[
          "operation-default-response",
          "oas3-unused-components",
          "oas2-valid-schema-example",
          "oas2-valid-media-example",
          "oas3-valid-media-example",
        ].map((name) => `  ${name}: { given: $, then: { function: truthy } }`),
      ].join("\n"),
    })
    const of = (name: string): number | undefined => severities.ruleset.rules[name]?.severity
    expect([of("operation-default-response"), of("oas3-unused-components"), of("oas2-valid-schema-example")]).toEqual([
      0, 0, 1,
    ])
    expect([of("oas2-valid-media-example"), of("oas3-valid-media-example")]).toEqual([0, 2])
  })

  it("reads format names as the migrator turns them into identifiers", async () => {
    const loaded = await load("/r.yaml", {
      "/r.yaml": "formats: [json-schema-draft7, json-schema-2019-09, oas3.1]\nrules: {}\n",
    })
    expect(loaded.ruleset.formats.map((format) => format.displayName)).toEqual([
      "JSON Schema Draft 7",
      "JSON Schema Draft 2019-09",
      "OpenAPI 3.1.x",
    ])
  })

  it("reports function modules that fail to load", async () => {
    const failing: Partial<LoaderIO> = {
      ...memory({ "/r.yaml": "functions: [a]\nrules: {}\n" }),
      importModule: () => Promise.reject(Object.assign(new Error("gone"), { code: "ERR_MODULE_NOT_FOUND" })),
    }
    await expect(loadRuleset("/r.yaml", { io: failing })).rejects.toThrow("Cannot find module './functions/a.js'")
    const broken: Partial<LoaderIO> = { ...failing, importModule: () => Promise.reject(new Error("syntax")) }
    await expect(loadRuleset("/r.yaml", { io: broken })).rejects.toThrow("syntax")
    const thrown: Partial<LoaderIO> = { ...failing, importModule: () => Promise.reject("text") }
    await expect(loadRuleset("/r.yaml", { io: thrown })).rejects.toBe("text")
  })

  it("rejects override extends the migrator cannot read", async () => {
    await expect(load("/r.yaml", { "/r.yaml": "overrides:\n  - files: [a]\n    extends: 1\n" })).rejects.toThrow(
      "1 is not an array",
    )
    await expect(load("/r.yaml", { "/r.yaml": "overrides:\n  - files: [a]\n    extends: [1]\n" })).rejects.toThrow(
      "1 is not a string",
    )
  })

  it("compares severities as the migrator does, numbers and definitions included", async () => {
    const base = "rules:\n  operation-default-response: { given: $, then: { function: truthy } }\n"
    const numeric = 'extends: ./base.yaml\nrules:\n  operation-2xx-response: "0"\n  operation-default-response: error\n'
    await expect(load("/r.yaml", { "/r.yaml": numeric, "/base.yaml": base })).rejects.toThrow()
    const definition =
      "extends: ./base.yaml\nrules:\n  operation-2xx-response: hint\n  operation-default-response: { given: $, then: { function: falsy } }\n"
    const loaded = await load("/r.yaml", { "/r.yaml": definition, "/base.yaml": base })
    expect(loaded.ruleset.rules["operation-default-response"]?.severity).toBe(3)
  })

  it("rejects what the migrator's transformers reject", async () => {
    await expect(
      load("/r.yaml", { "/r.yaml": "rules:\n  a: { given: $, formats: oas3, then: { function: truthy } }\n" }),
    ).rejects.toThrow("oas3 is not an array")
    await expect(
      load("/r.yaml", { "/r.yaml": "rules:\n  a: { given: $, formats: [1], then: { function: truthy } }\n" }),
    ).rejects.toThrow("1 is not a string")
    await expect(load("/r.yaml", { "/r.yaml": "rules:\n  a: { given: $, then: { function: 1 } }\n" })).rejects.toThrow(
      "1 is not a string",
    )
    await expect(load("/r.yaml", { "/r.yaml": "rules:\n  formats: x\n" })).rejects.toThrow("Invalid ruleset provided")
    await expect(load("/r.yaml", { "/r.yaml": "overrides:\n  - files: [a]\n    rules: 1\n" })).rejects.toThrow()
    await expect(load("/r.yaml", { "/r.yaml": "functions: [1]\nrules: {}\n" })).rejects.toThrow(
      "Invalid ruleset provided",
    )
  })

  it("resolves npm packages and scoped names from the ruleset's directory, else relative files", async () => {
    const loaded = await load("/r/r.yaml", {
      "/r/r.yaml": "extends: [my-rules, plain.yaml, '@scope/rules.yaml', /abs/x.yaml]\n",
      "/r/node_modules/my-rules/index.yaml": "rules: {}\n",
      "/r/plain.yaml": "rules: {}\n",
      "/r/@scope/rules.yaml": "rules: {}\n",
      "/abs/x.yaml": "rules: {}\n",
    })
    expect(loaded.files).toEqual([
      "/r/r.yaml",
      "/r/node_modules/my-rules/index.yaml",
      "/r/plain.yaml",
      "/r/@scope/rules.yaml",
      "/abs/x.yaml",
    ])
  })

  it("keeps alias targets and overrides that are not objects as written", async () => {
    await expect(
      load("/r.yaml", {
        "/r.yaml": "aliases:\n  A: [$.a]\n  B: { targets: 1 }\n  C: { targets: [1] }\noverrides: [1]\n",
      }),
    ).rejects.toThrow()
  })
})

const extend = (name: string) => loadRuleset("/r.yaml", { io: memory({ "/r.yaml": `extends: [[${name}, all]]\n` }) })

describe("loadRuleset: built-in rulesets of src/rules", () => {
  it("extends spectral:oas", async () => {
    const loaded = await loadRuleset("/r.yaml", {
      io: memory({ "/r.yaml": "extends: [[spectral:oas, off]]\nrules:\n  info-contact: error\n" }),
    })
    expect(loaded.ruleset.rules["info-contact"]).toMatchObject({ severity: 0, enabled: true })
  })

  it("extends the aspec: presets by their legacy fast-lint: names too", async () => {
    const [current, legacy] = await Promise.all([extend("aspec:protoapi"), extend("fast-lint:protoapi")])
    expect(Object.keys(legacy.ruleset.rules)).toEqual(Object.keys(current.ruleset.rules))
    expect(Object.keys(current.ruleset.rules).length).toBeGreaterThan(0)
  })
})

describe("loadRuleset errors", () => {
  it("rejects what the migrator rejects", async () => {
    await expect(load("/r.yaml", { "/r.yaml": "extends: [[./a.yaml, strict]]\n" })).rejects.toThrow(
      "Invalid ruleset provided",
    )
    await expect(load("/r.yaml", { "/r.yaml": "- 1\n" })).rejects.toThrow("Invalid ruleset provided")
    await expect(load("/r.yaml", { "/r.yaml": "rules: {}\nformats: [oas31]\n" })).rejects.toThrow(
      "'oas31' is not exported by @stoplight/spectral-formats",
    )
    await expect(load("/r.yaml", { "/r.yaml": "rules: {}\nfunctions: [gone]\n" })).rejects.toThrow(
      "Cannot find module './functions/gone.js'",
    )
    await expect(load("/missing.yaml", {})).rejects.toThrow("ENOENT: no such file or directory, open '/missing.yaml'")
    await expect(load("/r.yaml", { "/r.yaml": "extends: spectral:nope\n" })).rejects.toThrow(
      'Unknown built-in ruleset "spectral:nope"',
    )
  })

  it("locates validation errors in the YAML file", async () => {
    const error = await load("/r.yaml", {
      "/r.yaml": "rules:\n  a:\n    given: x\n    then: { function: truthy }\n",
    }).catch((e: unknown) => e)
    const [first] = (error as AggregateError).errors as { source: string; range: { start: { line: number } } }[]
    expect(first?.source).toBe("/r.yaml")
    expect(first?.range.start.line).toBe(2)
  })

  it("follows a cycle of YAML extends without looping", async () => {
    const loaded = await load("/a.yaml", {
      "/a.yaml": "extends: ./b.yaml\nrules:\n  a: { given: $, then: { function: truthy } }\n",
      "/b.yaml": "extends: ./a.yaml\nrules:\n  b: { given: $, then: { function: truthy } }\n",
    })
    expect(Object.keys(loaded.ruleset.rules).sort()).toEqual(["a", "b"])
  })
})

describe("loadRuleset: JavaScript rulesets", () => {
  it("compiles the default export, a compat Ruleset's definition, without rule members", async () => {
    const definition = { rules: { a: { given: "$", then: { function: custom }, rpcGuidelineCode: "X" } } }
    const loaded = await load(
      "/r/.spectral.js",
      {},
      { modules: { "/r/.spectral.js": definition }, ignoreRuleProperties: ["rpcGuidelineCode"] },
    )
    expect(Object.keys(loaded.ruleset.rules)).toEqual(["a"])
    const wrapped = { [Symbol.for("@api-spec/lint-compat.ruleset-definition")]: definition }
    await expect(load("/r/w.js", {}, { modules: { "/r/w.js": wrapped } })).rejects.toThrow()
    const ok = await load(
      "/r/w.js",
      {},
      { modules: { "/r/w.js": wrapped }, ignoreRuleProperties: ["rpcGuidelineCode"] },
    )
    expect(ok.source).toBe("/r/w.js")
  })

  it("rejects a module without an object export", async () => {
    await expect(load("/r/x.mjs", {}, { modules: { "/r/x.mjs": 1 } })).rejects.toThrow("No valid export found")
  })
})

describe("loadRuleset: remote rulesets (D-06)", () => {
  it("refuses remote rulesets unless their host is allowed", async () => {
    await expect(load("https://rules.example.com/r.yaml", {})).rejects.toThrow("its host is not allowed")
    await expect(load("/r.yaml", { "/r.yaml": "extends: https://rules.example.com/r.yaml\n" })).rejects.toThrow(
      "its host is not allowed",
    )
  })

  it("reads allowed YAML and JSON rulesets, never JavaScript", async () => {
    const allowed = { allowRemote: ["rules.example.com"] }
    const loaded = await load("https://rules.example.com/r.yaml", {}, allowed)
    expect(Object.keys(loaded.ruleset.rules)).toEqual(["remote"])
    const extended = await load(
      "/r.yaml",
      { "/r.yaml": "extends: [https://rules.example.com/yaml-endpoint]\n" },
      { allowRemote: true },
    )
    expect(Object.keys(extended.ruleset.rules)).toEqual(["remote"])
    await expect(load("https://rules.example.com/r.js", {}, allowed)).rejects.toThrow("remote code is never run")
    await expect(load("/r.yaml", { "/r.yaml": "extends: https://rules.example.com/r.js\n" }, allowed)).rejects.toThrow(
      "remote code is never run",
    )
    await expect(
      load("/r.yaml", { "/r.yaml": "extends: https://rules.example.com/broken\n" }, allowed),
    ).rejects.toThrow("remote code is never run")
    await expect(load("https://rules.example.com/f.yaml", {}, allowed)).resolves.toBeDefined()
  })

  it("resolves relative extends of a remote ruleset on its host, and refuses its functions", async () => {
    const io = memory({})
    const remote = await loadRuleset("https://rules.example.com/dir/r.yaml", {
      allowRemote: ["rules.example.com"],
      io: {
        ...io,
        fetchText: (url) =>
          Promise.resolve({
            text: url.endsWith("r.yaml") ? "extends: ./base.yaml\n" : "rules: {}\n",
            contentType: null,
          }),
      },
    })
    expect(remote.files).toEqual(["https://rules.example.com/dir/r.yaml", "https://rules.example.com/dir/base.yaml"])
    await expect(
      loadRuleset("https://rules.example.com/f.yaml", {
        allowRemote: true,
        io: { ...io, fetchText: () => Promise.resolve({ text: "functions: [x]\nrules: {}\n", contentType: null }) },
      }),
    ).rejects.toThrow("remote code")
  })
})
