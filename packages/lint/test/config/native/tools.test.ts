// The parts of an `aspec-lint.yaml` that external tools run: tool presets and ruleset files of `extends`, one
// configuration per tool with the settings the native rules do not define (and those naming native catalog rules, optional), and one per `import:` entry.

import { describe, expect, it } from "vite-plus/test"
import type { LoaderIO } from "../../../src/config/io.ts"
import { loadRuleset } from "../../../src/config/load.ts"
import { isToolRuleset } from "../../../src/config/native/files.ts"

const memory = (files: Readonly<Record<string, string>>): Partial<LoaderIO> => ({
  readFile: (file) => {
    const text = files[file]
    return text === undefined ? Promise.reject(new Error(`ENOENT: ${file}`)) : Promise.resolve(text)
  },
  listDirectory: () => Promise.resolve(undefined),
})

const load = (config: string) => loadRuleset("/p/aspec-lint.yaml", { io: memory({ "/p/aspec-lint.yaml": config }) })

describe("tool configurations of aspec-lint.yaml", () => {
  it("gather the presets and ruleset files of one tool, with the settings no rule of the IR takes", async () => {
    const loaded = await load(
      "extends: [spectral:oas, [./.spectral.yaml, all], redocly:recommended]\nrules:\n  info-contact: off\n  oas3-api-servers: { severity: error, options: { a: 1 } }\n  mine:\n    on: Api\n    then: { property: name, defined: true }\n",
    )
    // a native catalog id also adds the native rule; the tools may have a rule of that name
    expect(Object.keys(loaded.ruleset.rules)).toEqual(["mine", "info-contact"])
    const setting = [
      { name: "oas3-api-servers", severity: "error", options: { a: 1 } },
      { name: "info-contact", severity: "off", optional: true },
    ]
    expect(loaded.tools).toEqual([
      {
        tool: "spectral",
        origin: "/p/aspec-lint.yaml",
        extends: [
          { kind: "preset", name: "spectral:oas", mode: "recommended" },
          { kind: "file", file: "/p/.spectral.yaml", mode: "all" },
        ],
        rules: setting,
      },
      {
        tool: "redocly",
        origin: "/p/aspec-lint.yaml",
        extends: [{ kind: "preset", name: "redocly:recommended", mode: "recommended" }],
        rules: setting,
      },
    ])
  })

  it("run each import with the tool of its dialect, and reject one whose tool is unknown", async () => {
    const loaded = await load(
      "import: [redocly.yaml, { file: rules.yaml, dialect: vacuum }, { file: 'https://e.org/r.yaml', dialect: spectral }]\n",
    )
    expect(loaded.tools).toEqual([
      { tool: "redocly", origin: "/p/aspec-lint.yaml", file: "/p/redocly.yaml" },
      { tool: "spectral", origin: "/p/aspec-lint.yaml", file: "/p/rules.yaml" },
      { tool: "spectral", origin: "/p/aspec-lint.yaml", file: "https://e.org/r.yaml" },
    ])
    await expect(load("import: [rules.yaml]\n")).rejects.toThrow(
      "/p/aspec-lint.yaml: cannot tell which tool reads /p/rules.yaml: write { file, dialect }",
    )
  })

  it("take an extends URL as a ruleset file, and a rule file that is not a mapping as no ruleset", async () => {
    const remote = await load("extends: [https://e.org/r.yaml]\n")
    expect(remote.tools).toEqual([
      {
        tool: "spectral",
        origin: "/p/aspec-lint.yaml",
        extends: [{ kind: "file", file: "https://e.org/r.yaml", mode: "recommended" }],
      },
    ])
    const listed = loadRuleset("/p/aspec-lint.yaml", {
      io: memory({ "/p/aspec-lint.yaml": "extends: [./list.yaml]\n", "/p/list.yaml": "[]\n" }),
    })
    expect(await isToolRuleset("/p/list.yaml", memory({ "/p/list.yaml": "[]\n" }) as LoaderIO)).toBe(false)
    expect(await isToolRuleset("/p/r.yaml", memory({ "/p/r.yaml": "functions: [f]\n" }) as LoaderIO)).toBe(true)
    const json = memory({ "/p/r.json": '{ "rules": { "x": { "given": "$" } } }' }) as LoaderIO
    expect(await isToolRuleset("/p/r.json", json)).toBe(true)
    // read as a rule file of the linter's own, which must be a mapping
    await expect(listed).rejects.toMatchObject({
      errors: [expect.objectContaining({ message: "#: must be an object", source: "/p/list.yaml" })],
    })
  })
})
