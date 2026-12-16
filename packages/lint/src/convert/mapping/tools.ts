// The configuration formats the converter reads, by tool: the file names that identify each format, the shape of its
// configuration, its preset names, and the words of its declarative rules (functions, assertions, casings, message
// placeholders, formats, severities). Written from the tools' public documentation of their configuration formats;
// the only module of the converter besides the mapping tables that names the tools.

/** A tool whose configurations the converter reads. */
export type Tool = "spectral" | "redocly" | "graphql-eslint" | "buf"

/** The tools whose configurations the converter reads. */
export const TOOLS: readonly Tool[] = ["spectral", "redocly", "graphql-eslint", "buf"]

/**
 * The shape of a tool's configuration: rules with `given`/`then` (`rulesets`), rule settings with configurable rules
 * (`assertions`), plugin rule settings (`plugin`), or module lint settings (`module`).
 */
export type Shape = "rulesets" | "assertions" | "plugin" | "module"

export const SHAPES: Readonly<Record<Tool, Shape>> = {
  spectral: "rulesets",
  redocly: "assertions",
  "graphql-eslint": "plugin",
  buf: "module",
}

/** The tool of each shape. */
export const TOOL_OF_SHAPE: Readonly<Record<Shape, Tool>> = {
  rulesets: "spectral",
  assertions: "redocly",
  plugin: "graphql-eslint",
  module: "buf",
}

/**
 * File names that identify a format (anything else given explicitly is read by its members or as a `rulesets` file): the
 * names discovery finds and the other names the tools read.
 */
const FILE_NAMES: readonly (readonly [RegExp, Tool])[] = [
  [/^\.?redocly\.ya?ml$/, "redocly"],
  [/^buf\.ya?ml$/, "buf"],
  [/^eslint\.config\.(?:js|mjs|cjs|ts|mts|cts)$/, "graphql-eslint"],
  [/^\.eslintrc(?:\.(?:json|ya?ml|js|cjs))?$/, "graphql-eslint"],
  [/^\.?spectral\.(?:ya?ml|json|[cm]?[jt]s)$/, "spectral"],
]

/** The tool of a configuration file by its base name; undefined for a name of no known format. */
export const toolOfName = (name: string): Tool | undefined => FILE_NAMES.find(([pattern]) => pattern.test(name))?.[1]

/** The dialects of configurations another tool reads: a vacuum ruleset is a Spectral ruleset. */
const DIALECT_TOOLS: ReadonlyMap<string, Tool> = new Map([["vacuum", "spectral"]])

/** The tool that reads a configuration dialect (a tool's name, or a dialect another tool reads); undefined for any other. */
export const toolOfDialect = (dialect: string): Tool | undefined =>
  TOOLS.find((tool) => tool === dialect) ?? DIALECT_TOOLS.get(dialect)

/** The dialect name an `import:` entry of `aspec-lint.yaml` gives a tool's file (absent: known from the file name). */
export const IMPORT_DIALECTS: Readonly<Partial<Record<Tool, string>>> = {
  spectral: "spectral",
  redocly: "redocly",
  buf: "buf",
}

// ---- rulesets (given/then) ----

/** Built-in ruleset aliases a `rulesets` file extends. */
export const RULESET_PRESETS = ["spectral:oas", "spectral:asyncapi", "spectral:arazzo"] as const

/**
 * Built-in sets of another tool a `rulesets` file may extend that are out of scope by decision (they are reported, and
 * a kept file extended with its rules off drops them).
 */
export const UNSUPPORTED_SETS: readonly { readonly prefix: string; readonly note: string }[] = [
  { prefix: "vacuum:", note: "vacuum's built-in rule sets are not supported" },
]

/** The modes an extends entry may give. */
export const EXTENDS_MODES = ["recommended", "all", "off"] as const

/** Severity names and numbers of `rulesets` files, as native severities (`true`: the rule's default). */
export const RULESET_SEVERITIES: Readonly<Record<string, string>> = {
  error: "error",
  warn: "warn",
  info: "info",
  hint: "hint",
  off: "off",
  "0": "error",
  "1": "warn",
  "2": "info",
  "3": "hint",
  "-1": "off",
  false: "off",
}

/**
 * Format names of `rulesets` files: the API type and the native version names of the same documents. `wider`: the
 * native names stand for more documents (a minor AsyncAPI version becomes its major version, reported).
 */
export const RULESET_FORMATS: Readonly<
  Record<string, { readonly family: string; readonly formats: readonly string[]; readonly wider?: true }>
> = {
  oas2: { family: "openapi", formats: ["oas2"] },
  oas3: { family: "openapi", formats: ["oas3_0", "oas3_1", "oas3_2"] },
  oas3_0: { family: "openapi", formats: ["oas3_0"] },
  oas3_1: { family: "openapi", formats: ["oas3_1"] },
  oas3_2: { family: "openapi", formats: ["oas3_2"] },
  aas2: { family: "asyncapi", formats: ["async2"] },
  aas2_0: { family: "asyncapi", formats: ["async2"], wider: true },
  aas2_1: { family: "asyncapi", formats: ["async2"], wider: true },
  aas2_2: { family: "asyncapi", formats: ["async2"], wider: true },
  aas2_3: { family: "asyncapi", formats: ["async2"], wider: true },
  aas2_4: { family: "asyncapi", formats: ["async2"], wider: true },
  aas2_5: { family: "asyncapi", formats: ["async2"], wider: true },
  aas2_6: { family: "asyncapi", formats: ["async2"], wider: true },
  aas3: { family: "asyncapi", formats: ["async3"] },
  aas3_0: { family: "asyncapi", formats: ["async3"], wider: true },
  aas3_1: { family: "asyncapi", formats: ["async3"], wider: true },
  arazzo1_0: { family: "arazzo", formats: ["arazzo1"], wider: true },
}

/** The core functions of `rulesets` files (any other function is custom code). */
export const CORE_FUNCTIONS = [
  "alphabetical",
  "casing",
  "defined",
  "enumeration",
  "falsy",
  "length",
  "or",
  "pattern",
  "schema",
  "truthy",
  "typedEnum",
  "undefined",
  "unreferencedReusableObject",
  "xor",
] as const

export type CoreFunction = (typeof CORE_FUNCTIONS)[number]

/** The options each core function takes. */
export const FUNCTION_OPTIONS: Readonly<Record<CoreFunction, readonly string[]>> = {
  alphabetical: ["keyedBy"],
  casing: ["type", "disallowDigits", "separator"],
  defined: [],
  enumeration: ["values"],
  falsy: [],
  length: ["min", "max"],
  or: ["properties"],
  pattern: ["match", "notMatch"],
  schema: ["schema", "dialect", "allErrors"],
  truthy: [],
  typedEnum: [],
  undefined: [],
  unreferencedReusableObject: ["reusableObjectsLocation"],
  xor: ["properties"],
}

/** Casing types of the `casing` function, as the native `casing` assertion names them. */
export const FUNCTION_CASINGS: Readonly<Record<string, string>> = {
  flat: "flat",
  camel: "camel",
  pascal: "pascal",
  kebab: "kebab",
  cobol: "upper-kebab",
  snake: "snake",
  macro: "upper-snake",
}

/** Message placeholders of `rulesets` files with a native placeholder of the same meaning. */
export const RULESET_PLACEHOLDERS: Readonly<Record<string, string>> = {
  error: "{error}",
  property: "{property}",
  value: "{value}",
  path: "{path}",
  description: "{description}",
}

// ---- assertions (configurable rules) ----

/** The prefix of a configurable rule's name. */
export const CONFIGURABLE_PREFIX = "rule/"

/** Built-in configuration names an `assertions` file extends. */
export const ASSERTION_PRESETS = ["minimal", "recommended", "recommended-strict", "all", "spec"] as const

/** The configuration a root `assertions` file without `extends` extends. */
export const DEFAULT_PRESET = "recommended"

/** The version sections of an `assertions` file, with the API type and the native formats each stands for. */
export const VERSION_SECTIONS: Readonly<
  Record<string, { readonly family: string; readonly formats: readonly string[] }>
> = {
  oas2: { family: "openapi", formats: ["oas2"] },
  oas3_0: { family: "openapi", formats: ["oas3_0"] },
  oas3_1: { family: "openapi", formats: ["oas3_1"] },
  oas3_2: { family: "openapi", formats: ["oas3_2"] },
  async2: { family: "asyncapi", formats: ["async2"] },
  async3: { family: "asyncapi", formats: ["async3"] },
  arazzo1: { family: "arazzo", formats: ["arazzo1"] },
}

/** Severities of `assertions` files. */
export const ASSERTION_SEVERITIES: Readonly<Record<string, string>> = { error: "error", warn: "warn", off: "off" }

/** Casing names of the `casing` assertion, as the native `casing` assertion names them. */
export const ASSERTION_CASINGS: Readonly<Record<string, string>> = {
  flatcase: "flat",
  camelCase: "camel",
  PascalCase: "pascal",
  "kebab-case": "kebab",
  "COBOL-CASE": "upper-kebab",
  snake_case: "snake",
  MACRO_CASE: "upper-snake",
}

/**
 * The assertions of configurable rules: the native assertion of the same meaning, and whether it is about the
 * object's keys when the rule names no property (`keys`) or about the object itself (`node`).
 */
export const ASSERTIONS: Readonly<Record<string, { readonly native: string; readonly target: "keys" | "node" }>> = {
  defined: { native: "defined", target: "node" },
  undefined: { native: "undefined", target: "node" },
  nonEmpty: { native: "nonEmpty", target: "node" },
  pattern: { native: "pattern", target: "keys" },
  notPattern: { native: "notPattern", target: "keys" },
  casing: { native: "casing", target: "keys" },
  enum: { native: "enum", target: "keys" },
  const: { native: "const", target: "node" },
  minLength: { native: "minLength", target: "node" },
  maxLength: { native: "maxLength", target: "node" },
  sortOrder: { native: "sortOrder", target: "node" },
  mutuallyExclusive: { native: "mutuallyExclusive", target: "node" },
  mutuallyRequired: { native: "mutuallyRequired", target: "node" },
  requireAny: { native: "or", target: "node" },
  disallowed: { native: "disallowed", target: "keys" },
  ref: { native: "ref", target: "node" },
}

/** The subject members of a configurable rule the converter reads. */
export const SUBJECT_MEMBERS = ["type", "property", "filterInParentKeys", "filterOutParentKeys", "matchParentKeys"]

/** Message placeholders of configurable rules with a native placeholder of the same meaning. */
export const ASSERTION_PLACEHOLDERS: Readonly<Record<string, string>> = { property: "{property}" }

// ---- plugin rule settings ----

/** The prefix of the plugin's rule names in an ESLint configuration. */
export const PLUGIN_PREFIX = "@graphql-eslint/"

/** Preset references of the plugin (legacy `extends` names and flat-config names), by preset id of the table. */
export const PLUGIN_PRESETS: Readonly<Record<string, string>> = {
  "plugin:@graphql-eslint/schema-recommended": "schema-recommended",
  "plugin:@graphql-eslint/schema-all": "schema-all",
  "plugin:@graphql-eslint/schema-relay": "schema-relay",
  "plugin:@graphql-eslint/operations-recommended": "operations-recommended",
  "plugin:@graphql-eslint/operations-all": "operations-all",
  "flat/schema-recommended": "schema-recommended",
  "flat/schema-all": "schema-all",
  "flat/schema-relay": "schema-relay",
  "flat/operations-recommended": "operations-recommended",
  "flat/operations-all": "operations-all",
}

/** Severities of plugin settings. */
export const PLUGIN_SEVERITIES: Readonly<Record<string, string>> = {
  off: "off",
  warn: "warn",
  error: "error",
  "0": "off",
  "1": "warn",
  "2": "error",
}

// ---- module lint settings ----

/** The section of a module configuration that holds the lint settings. */
export const MODULE_LINT = "lint"

/** Lint options of a module configuration with a native rule option: option → [native id, native option]. */
export const MODULE_OPTIONS: Readonly<Record<string, readonly [string, string]>> = {
  enum_zero_value_suffix: ["enum-zero-value-unspecified", "suffix"],
}

/** Lint options of a module configuration that change no native rule (reported when set). */
export const MODULE_IGNORED_OPTIONS = [
  "service_suffix",
  "allow_comment_ignores",
  "disallow_comment_ignores",
  "rpc_allow_same_request_response",
  "rpc_allow_google_protobuf_empty_requests",
  "rpc_allow_google_protobuf_empty_responses",
  "disable_builtin",
] as const

/** The default selection of a module configuration without `use`. */
export const MODULE_DEFAULT_USE: Readonly<Record<string, string>> = {
  v1beta1: "DEFAULT",
  v1: "DEFAULT",
  v2: "STANDARD",
}
