// `aspec lint migrate` from ESLint configurations with graphql-eslint (stage TG): `.eslintrc` files and flat configs,
// graphql-eslint's presets and settings, the schema graphql-config names, settings aspec lint cannot run dropped.

import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterAll, describe, expect, it } from "vite-plus/test"
import { loadRuleset } from "../../../src/config/load.ts"
import { isEslintConfig } from "../../../src/config/migration/eslint.ts"
import { migrateConfiguration } from "../../../src/config/migration/lazy.ts"

const dirs: string[] = []

const tree = (files: Readonly<Record<string, string>>): string => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "aspec-lint-eslint-migration-")))
  dirs.push(dir)
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true })
    writeFileSync(join(dir, name), text)
  }
  return dir
}

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

const ESLINTRC = JSON.stringify({
  root: true,
  extends: "eslint:recommended",
  rules: { semi: "error" },
  overrides: [
    {
      files: ["*.graphql"],
      parser: "@graphql-eslint/eslint-plugin",
      extends: ["plugin:@graphql-eslint/schema-recommended", "plugin:@graphql-eslint/flat/schema-relay", "plugin:x/y"],
      parserOptions: { graphQLConfig: { schema: "./schema.graphql" } },
      rules: {
        "@graphql-eslint/strict-id-in-types": "off",
        "@graphql-eslint/require-description": [2, { types: true }],
        "@graphql-eslint/no-root-type": [1, { disallow: ["subscription"] }],
        "@graphql-eslint/naming-convention": ["error", { "FieldDefinition > Name": "camelCase" }],
        "@graphql-eslint/no-anonymous-operations": "error",
      },
    },
  ],
})

describe("migrate from ESLint", () => {
  it("knows ESLint configuration names", () => {
    expect(
      [".eslintrc", ".eslintrc.json", ".eslintrc.yml", "eslint.config.mjs", "eslint.config.ts"].map(isEslintConfig),
    ).toEqual([true, true, true, true, true])
    expect(isEslintConfig("redocly.yaml")).toBe(false)
  })

  it("writes graphql-eslint's presets, settings and schema as aspec-lint.yaml", async () => {
    const cwd = tree({ ".eslintrc.json": ESLINTRC, "schema.graphql": "type Query { a: Int }\n" })
    const result = await migrateConfiguration({ cwd, files: [".eslintrc.json"], write: true })
    expect(result.text).toMatchSnapshot()
    expect(result.notes).toEqual([
      '@graphql-eslint/naming-convention is not migrated: "naming-convention": the selector "FieldDefinition > Name" is not supported (supported: kinds and [path=value] attribute tests, comma-separated)',
      "@graphql-eslint/no-anonymous-operations is not migrated: aspec lint has no such GraphQL schema rule (operation rules are not ported)",
    ])
    expect(readFileSync(join(cwd, "aspec-lint.yaml"), "utf8")).toBe(result.text)
    const loaded = await loadRuleset(join(cwd, "aspec-lint.yaml"))
    const rule = loaded.forSource(join(cwd, "schema.graphql"), []).rules["@graphql-eslint/require-description"]
    expect(rule?.type === "native" ? rule.options : undefined).toEqual({ types: true })
  })

  it("reads a flat config and graphql-config's schema", async () => {
    const cwd = tree({
      "eslint.config.mjs": `export default Promise.resolve([
  null,
  { files: ["**/*.gql"] },
  { files: ["**/*.js"], rules: { semi: "error" } },
  {
    files: ["**/*.graphql"],
    languageOptions: { parserOptions: { foo: 1 } },
    rules: { "@graphql-eslint/naming-convention": ["error", { FieldDefinition: { forbiddenPatterns: [/^get/i] } }] },
  },
])
`,
      ".graphqlrc": "schema: schemas/*.graphql\n",
    })
    const result = await migrateConfiguration({ cwd, from: "eslint" })
    expect(result.text).toMatchSnapshot()
    expect(result.sources).toEqual([{ file: join(cwd, "eslint.config.mjs"), dialect: "eslint" }])
  })

  it("reads an .eslintrc in YAML and an object flat config", async () => {
    const presets = tree({ ".eslintrc.yml": "extends: plugin:@graphql-eslint/schema-all\n" })
    expect((await migrateConfiguration({ cwd: presets, from: "eslint" })).config).toEqual({
      extends: ["graphql-eslint:schema-all"],
    })
    const yaml = tree({ ".eslintrc": 'rules:\n  "@graphql-eslint/known-type-names": warn\n' })
    expect((await migrateConfiguration({ cwd: yaml, from: "eslint" })).config).toEqual({
      rules: { "@graphql-eslint/known-type-names": "warn" },
    })
    const flat = tree({ "eslint.config.js": 'export default { rules: { "@graphql-eslint/known-type-names": 2 } }\n' })
    expect((await migrateConfiguration({ cwd: flat, files: ["eslint.config.js"] })).config).toEqual({
      rules: { "@graphql-eslint/known-type-names": "error" },
    })
  })

  it("fails without an ESLint configuration, for one that cannot be read or imported, and mixed with other files", async () => {
    const empty = tree({ "a.txt": "" })
    await expect(migrateConfiguration({ cwd: empty, from: "eslint" })).rejects.toThrow("no ESLint configuration found")
    await expect(migrateConfiguration({ cwd: empty, files: [".eslintrc.json"] })).rejects.toThrow("cannot be read")
    const broken = tree({ "eslint.config.mjs": "throw new Error('boom')\n" })
    await expect(migrateConfiguration({ cwd: broken, from: "eslint" })).rejects.toThrow(
      "eslint.config.mjs cannot be imported: boom",
    )
    const mixed = tree({ ".eslintrc.json": "{}", ".spectral.yaml": "extends: [spectral:oas]\n" })
    await expect(migrateConfiguration({ cwd: mixed, files: [".eslintrc.json", ".spectral.yaml"] })).rejects.toThrow(
      "an ESLint configuration is migrated without other vendor files",
    )
  })
})
