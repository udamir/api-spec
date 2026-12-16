// Shared helpers of the converter's tests: a small mapping (built from test tables), a catalog of given facts, an
// in-memory file system and the context they make.

import { dirname, join } from "node:path"
import { defaultIO, type LoaderIO } from "../../src/config/index.ts"
import { buildMapping, type MappedPreset, type MappedRule, type ToolTable } from "../../src/convert/mapping/index.ts"
import type { Tool } from "../../src/convert/mapping/tools.ts"
import type { CatalogFacts, ConvertContext } from "../../src/convert/settings/context.ts"
import type { NativePresetName } from "../../src/convert/settings/draft.ts"

export const CWD = "/work"

/** One native rule of a test catalog. */
export interface FakeSpec {
  readonly id: string
  readonly families?: readonly string[]
  readonly presets?: readonly NativePresetName[]
  readonly severity?: string
  readonly options?: readonly string[]
}

/** The catalog facts of `specs`. */
export const facts = (specs: readonly FakeSpec[]): CatalogFacts => {
  const byId = new Map(specs.map((spec) => [spec.id, spec]))
  return {
    has: (id) => byId.has(id),
    familiesOf: (id) => byId.get(id)?.families ?? [],
    presetIds: (preset) => new Set(specs.filter((spec) => spec.presets?.includes(preset)).map((spec) => spec.id)),
    severityOf: (id) => byId.get(id)?.severity ?? "warn",
    optionsOf: (id) => {
      const spec = byId.get(id)
      return spec === undefined ? undefined : (spec.options ?? [])
    },
    presetName: (preset) => `aspec:${preset}`,
  }
}

const rule = (id: string, native: readonly string[], extra: Partial<MappedRule> = {}): MappedRule => ({
  id,
  native,
  fidelity: native.length === 0 ? "none" : "same",
  ...extra,
})

/** Test tables: a few rules and presets per tool. */
export const TABLES: Readonly<Record<Tool, ToolTable>> = {
  spectral: {
    presets: [
      { id: "spectral:oas", families: ["openapi"] },
      { id: "spectral:asyncapi", families: ["asyncapi"], native: "all" },
      { id: "spectral:arazzo", families: ["arazzo"], reason: "out-of-scope", note: "not mapped" },
    ],
    rules: [
      rule("operation-tags", ["operation-tags-present"], { presets: ["spectral:oas", "spectral:oas#recommended"] }),
      rule("info-contact", ["info-contact"], { presets: ["spectral:oas"] }),
      rule("path-keys-no-trailing-slash", [], { presets: ["spectral:oas", "spectral:oas#recommended"] }),
      rule("operation-description", ["operation-description"], { fidelity: "similar", note: "close" }),
      rule("asyncapi-tags", ["channel-tags"], { presets: ["spectral:asyncapi"] }),
    ],
  },
  redocly: {
    presets: [
      { id: "recommended", families: ["openapi"], native: "recommended" },
      { id: "minimal", families: ["openapi"], native: "spec" },
      { id: "all", families: ["openapi"] },
    ],
    rules: [
      rule("operation-summary", ["operation-summary"], { presets: ["recommended", "all"] }),
      rule("info-license", ["info-license"], { presets: ["all"] }),
      rule("no-ambiguous-paths", [], { presets: ["recommended"] }),
      rule("tag-description", ["tag-description"], { options: { min: "minimum" } }),
    ],
  },
  "graphql-eslint": {
    presets: [
      { id: "schema-recommended", families: ["graphapi"], native: "recommended" },
      { id: "operations-recommended", families: ["graphapi"], reason: "out-of-scope", note: "operations" },
    ],
    rules: [
      rule("naming-convention", ["type-name-pascal"], {
        fidelity: "similar",
        options: { types: "casing" },
        presets: ["schema-recommended"],
      }),
      rule("require-description", ["description-present"], { presets: ["schema-recommended"] }),
      rule("known-type-names", [], { reason: "out-of-scope" }),
    ],
  },
  buf: {
    presets: [
      { id: "MINIMAL", families: ["protoapi"] },
      { id: "STANDARD", families: ["protoapi"] },
      { id: "DEFAULT", families: ["protoapi"], members: "STANDARD" },
    ],
    rules: [
      rule("ENUM_PASCAL_CASE", ["enum-name-pascal"], { presets: ["MINIMAL", "STANDARD"] }),
      rule("ENUM_ZERO_VALUE_SUFFIX", ["enum-zero-value-unspecified"], { presets: ["STANDARD"] }),
      rule("FIELD_LOWER_SNAKE_CASE", ["field-name-snake"], { presets: ["STANDARD"] }),
      rule("PACKAGE_NO_IMPORT_CYCLE", [], { presets: ["STANDARD"] }),
    ],
  },
}

/** Node types of configurable rules. */
export const TYPES: Readonly<Record<string, readonly string[]>> = {
  Operation: ["oas:Operation", "asyncapi:Operation"],
  Info: ["oas:Info"],
  Workflow: ["arazzo:Workflow"],
  Other: ["graphapi:Type"],
}

export const TEST_MAPPING = buildMapping(TABLES, TYPES)

/** The native rules of the test catalog. */
export const SPECS: readonly FakeSpec[] = [
  { id: "operation-tags-present", families: ["openapi"], presets: ["recommended", "all"] },
  { id: "info-contact", families: ["openapi"], presets: ["all"] },
  { id: "operation-summary", families: ["openapi"], presets: ["spec", "recommended", "all"], severity: "error" },
  { id: "info-license", families: ["openapi"], presets: ["all"] },
  { id: "tag-description", families: ["openapi"], options: ["minimum"] },
  { id: "operation-description", families: ["openapi"] },
  { id: "channel-tags", families: ["asyncapi"], presets: ["all"] },
  { id: "type-name-pascal", families: ["graphapi"], presets: ["recommended", "all"], options: ["casing"] },
  { id: "description-present", families: ["graphapi"], presets: ["all"] },
  { id: "enum-name-pascal", families: ["protoapi"], presets: ["recommended", "all"] },
  { id: "enum-zero-value-unspecified", families: ["protoapi"], presets: ["recommended", "all"], options: ["suffix"] },
  { id: "field-name-snake", families: ["protoapi"], presets: ["recommended", "all"] },
  { id: "package-versioned", families: ["protoapi"], presets: ["recommended"] },
]

/** File access over `files` (absolute paths → text); directories list the names of their files. */
export const memoryIO = (files: Readonly<Record<string, string>>, packages: Readonly<Record<string, string>> = {}) => {
  const io: LoaderIO = {
    ...defaultIO,
    readFile: (file) => {
      const text = files[file]
      return text === undefined ? Promise.reject(new Error(`ENOENT: ${file}`)) : Promise.resolve(text)
    },
    resolvePackage: (specifier) => packages[specifier],
    listDirectory: (path) => {
      const names = Object.keys(files)
        .filter((file) => dirname(file) === path)
        .map((file) => file.slice(path.length + 1))
      return Promise.resolve(names.length === 0 ? undefined : names)
    },
  }
  return io
}

/** A context over the test mapping and catalog, with the files of `files` (relative to `CWD`). */
export const testContext = (
  files: Readonly<Record<string, string>> = {},
  options: { readonly specs?: readonly FakeSpec[]; readonly packages?: Readonly<Record<string, string>> } = {},
): ConvertContext => ({
  cwd: CWD,
  mapping: TEST_MAPPING,
  catalog: facts(options.specs ?? SPECS),
  io: memoryIO(
    Object.fromEntries(Object.entries(files).map(([name, text]) => [join(CWD, name), text])),
    options.packages,
  ),
})

/** A preset of the test tables. */
export const presetOf = (tool: Tool, id: string): MappedPreset => {
  const preset = TEST_MAPPING.preset(tool, id)
  if (preset === undefined) throw new Error(`no preset ${id}`)
  return preset
}
