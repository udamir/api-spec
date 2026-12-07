// The JSON Schema of `fast-lint.yaml` and of the rule files it extends (draft 2020-12), built from the vocabulary of
// `@api-spec/lint-functions/assert`, so a word is defined once. `rules` members are new declarative rules (they have `on`)
// or settings of rules the file extends (a severity, or `{ severity }`).

import {
  CANONICAL_KINDS,
  CANONICAL_PROPERTIES,
  CASINGS,
  FAMILIES,
  FORMAT_KINDS,
  FORMATS,
  MEMBER_ASSERTIONS,
  PATH_FAMILIES,
  PRESENCE_ASSERTIONS,
  REFERENCE_STATES,
  STRING_FORMATS,
} from "@api-spec/lint-functions/assert"

type Schema = Readonly<Record<string, unknown>>

export const SEVERITIES = ["error", "warn", "info", "hint", "off", 0, 1, 2, 3] as const

/** JSON Schema's `if`/`then`/`else`: the one place the schema objects get a `then` member. */
const conditional = (condition: Schema, matched: Schema, otherwise?: Schema): Schema =>
  // oxlint-disable-next-line unicorn/no-thenable -- JSON Schema's `then` keyword
  ({ if: condition, then: matched, ...(otherwise === undefined ? {} : { else: otherwise }) })

const string: Schema = { type: "string" }
const strings: Schema = { type: "array", items: string }
const nonEmptyStrings: Schema = { type: "array", items: string, minItems: 1 }
const count: Schema = { type: "integer", minimum: 0 }
const severity: Schema = { enum: SEVERITIES }
const extension = { "^x-": {} }

const formats: Schema = {
  type: "array",
  minItems: 1,
  items: { enum: [...Object.keys(FAMILIES), ...Object.keys(FORMATS)] },
}

const kind: Schema = { enum: [...CANONICAL_KINDS, ...FORMAT_KINDS] }

const OBJECT: Schema = { type: "object" }
const ARRAY: Schema = { type: "array" }

const casing = conditional(
  OBJECT,
  {
    type: "object",
    required: ["type"],
    additionalProperties: false,
    properties: {
      type: { enum: CASINGS },
      disallowDigits: { type: "boolean" },
      separator: {
        type: "object",
        required: ["char"],
        additionalProperties: false,
        properties: { char: { type: "string", minLength: 1, maxLength: 1 }, allowLeading: { type: "boolean" } },
      },
    },
  },
  { enum: CASINGS },
)

const sortOrder = conditional(
  OBJECT,
  {
    type: "object",
    required: ["direction"],
    additionalProperties: false,
    properties: { direction: { enum: ["asc", "desc"] }, property: string },
  },
  { enum: ["asc", "desc"] },
)

const lengthRange = conditional(
  OBJECT,
  {
    type: "object",
    minProperties: 1,
    additionalProperties: false,
    properties: { min: { type: "number" }, max: { type: "number" } },
  },
  count,
)

const CHECK_REF = { $ref: "#/$defs/check" }

const assertions = (): Record<string, unknown> => ({
  ...Object.fromEntries(PRESENCE_ASSERTIONS.map((keyword) => [keyword, { type: "boolean" }])),
  ...Object.fromEntries(MEMBER_ASSERTIONS.map((keyword) => [keyword, { ...strings, minItems: 2 }])),
  pattern: string,
  notPattern: string,
  casing,
  enum: { type: "array" },
  const: {},
  disallowed: { type: "array" },
  minLength: count,
  maxLength: count,
  length: lengthRange,
  format: { enum: STRING_FORMATS },
  schema: { type: "object" },
  contains: { type: "array" },
  sortOrder,
  ref: { type: ["boolean", "string"] },
  references: { enum: REFERENCE_STATES },
  unique: kind,
  definedAt: { type: "string", minLength: 1 },
  count: {
    type: "object",
    required: ["path"],
    additionalProperties: false,
    minProperties: 2,
    properties: { path: string, min: count, max: count },
  },
})

const check: Schema = {
  type: "object",
  minProperties: 1,
  additionalProperties: false,
  properties: {
    property: { enum: CANONICAL_PROPERTIES },
    field: { type: "string", minLength: 1 },
    keys: { type: "boolean" },
    key: { const: true },
    formats,
    optional: { type: "boolean" },
    message: string,
    not: CHECK_REF,
    ...assertions(),
    ...Object.fromEntries(CANONICAL_PROPERTIES.map((property) => [property, conditional(OBJECT, CHECK_REF)])),
  },
}

const checks = conditional(ARRAY, { type: "array", minItems: 1, items: CHECK_REF }, CHECK_REF)

const kinds = conditional(ARRAY, { type: "array", minItems: 1, items: kind }, kind)

const POSITION_REF = { $ref: "#/$defs/position" }

/** A path position: its checks, the kinds it is limited to, and child patterns (`/name`, `/a/*`, …). */
const position: Schema = {
  type: "object",
  additionalProperties: false,
  patternProperties: { "^/": POSITION_REF },
  // oxlint-disable-next-line unicorn/no-thenable -- the position member `then`
  properties: { when: checks, then: checks, kinds },
}

const paths: Schema = {
  type: "object",
  minProperties: 1,
  additionalProperties: false,
  properties: Object.fromEntries(
    PATH_FAMILIES.map((family) => [
      family,
      { type: "object", minProperties: 1, additionalProperties: false, patternProperties: { "^/": POSITION_REF } },
    ]),
  ),
}

/**
 * The members a rule must have: `paths` (positions bring their checks), else kinds (`on` or `kinds`) and `then`.
 * `dialect: spectral` checks read `field` as Spectral does (any JSONPath).
 */
const targets = conditional(
  { required: ["paths"] },
  {},
  conditional({ required: ["kinds"] }, { required: ["kinds", "then"] }, { required: ["on", "then"] }),
)

const rule: Schema = {
  type: "object",
  ...targets,
  additionalProperties: false,
  patternProperties: extension,
  properties: {
    description: string,
    message: string,
    on: kinds,
    kinds,
    paths,
    follow: { enum: ["written", "resolved"] },
    dialect: { const: "spectral" },
    formats,
    when: checks,
    // oxlint-disable-next-line unicorn/no-thenable -- the rule member `then`
    then: checks,
    severity,
    resolved: { type: "boolean" },
    documentationUrl: string,
    category: conditional(ARRAY, nonEmptyStrings, string),
    aliases: strings,
  },
}

/**
 * A setting: a severity, `{ severity, options }` (`options`: a catalog rule's native options, chapter 15), or ESLint's
 * `[severity, options]` (graphql-eslint's rules, design 16 §16.6.7).
 */
const setting = conditional(
  OBJECT,
  {
    type: "object",
    required: ["severity"],
    additionalProperties: false,
    properties: { severity, options: { type: "object" } },
  },
  conditional(
    ARRAY,
    { type: "array", minItems: 1, maxItems: 2, prefixItems: [severity, { type: "object" }] },
    severity,
  ),
)

/**
 * A rule definition names targets (`on`, `kinds` or `paths`), a dialect, or the module that defines it; anything else is
 * a setting.
 */
const definition: Schema = {
  type: "object",
  anyOf: [
    { required: ["on"] },
    { required: ["kinds"] },
    { required: ["paths"] },
    { required: ["dialect"] },
    { required: ["module"] },
  ],
}

/**
 * A tree rule defined in a JavaScript or TypeScript module (`defineRule`, the rule API of `@api-spec/lint/rule`): the
 * module's default export is a definition or a list of them, and the one whose `id` is the rule's name is enabled, with
 * its own severity unless `severity` sets another, and `options` merged over its `options.defaults`.
 */
const moduleRule: Schema = {
  type: "object",
  required: ["module"],
  additionalProperties: false,
  patternProperties: extension,
  properties: { module: { type: "string", minLength: 1 }, severity, options: { type: "object" } },
}

/** A Redocly configurable rule (`dialect: redocly`): Redocly's members, checked by the Redocly dialect's compiler. */
const redoclyRuleSchema: Schema = {
  type: "object",
  required: ["dialect", "subject", "assertions"],
  additionalProperties: false,
  patternProperties: extension,
  properties: {
    dialect: { const: "redocly" },
    versions: {
      type: "array",
      minItems: 1,
      items: { enum: ["oas2", "oas3_0", "oas3_1", "oas3_2", "async2", "async3", "arazzo1"] },
    },
    subject: { type: "object" },
    assertions: { type: "object" },
    where: { type: "array" },
    message: string,
    severity: { enum: ["error", "warn", "off"] },
    suggest: { type: "array" },
    reference: string,
    description: string,
  },
}

const rules: Schema = {
  type: "object",
  additionalProperties: conditional(
    definition,
    conditional(
      { required: ["module"] },
      { $ref: "#/$defs/moduleRule" },
      conditional(
        { required: ["dialect"], properties: { dialect: { const: "redocly" } } },
        { $ref: "#/$defs/redoclyRule" },
        { $ref: "#/$defs/rule" },
      ),
    ),
    setting,
  ),
}

const settings: Schema = { type: "object", additionalProperties: setting }

const extendsEntry = conditional(
  ARRAY,
  { type: "array", prefixItems: [string, { enum: ["recommended", "all", "off"] }], minItems: 2, maxItems: 2 },
  string,
)

const api: Schema = {
  type: "object",
  required: ["name"],
  additionalProperties: false,
  patternProperties: extension,
  properties: { name: { type: "string", minLength: 1 }, entry: string, glob: string, rules: settings },
  oneOf: [{ required: ["entry"] }, { required: ["glob"] }],
}

const override: Schema = {
  type: "object",
  required: ["rules"],
  additionalProperties: false,
  minProperties: 2,
  properties: { apis: nonEmptyStrings, files: nonEmptyStrings, rules: settings },
}

const DEFS = { check, rule, position, redoclyRule: redoclyRuleSchema, moduleRule }

const common = {
  extends: conditional(ARRAY, { type: "array", items: extendsEntry }, string),
  rules,
  formats,
  description: string,
}

/** `import:` entries: a vendor file, its kind known from its name, or `{ file, dialect }`. */
const importEntry = conditional(
  OBJECT,
  {
    type: "object",
    required: ["file", "dialect"],
    additionalProperties: false,
    properties: { file: { type: "string", minLength: 1 }, dialect: { enum: ["spectral", "redocly", "vacuum"] } },
  },
  { type: "string", minLength: 1 },
)

const parserOptions: Schema = {
  type: "object",
  additionalProperties: false,
  properties: { duplicateKeys: severity, incompatibleValues: severity },
}

/**
 * The schema of `fast-lint.yaml`: `extends`, `rules`, `formats`, `import`, `ignoreFiles`, `parserOptions`, `apis`,
 * `overrides`.
 */
export const CONFIG_SCHEMA: Schema = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  type: "object",
  additionalProperties: false,
  patternProperties: extension,
  properties: {
    ...common,
    import: { type: "array", items: importEntry },
    ignoreFiles: { type: "array", items: { type: "string", minLength: 1 } },
    parserOptions,
    apis: { type: "array", items: api },
    overrides: { type: "array", items: override },
  },
  $defs: DEFS,
}

/** The schema of a rule file `fast-lint.yaml` extends: `extends`, `rules` and `formats`. */
export const RULES_FILE_SCHEMA: Schema = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  type: "object",
  additionalProperties: false,
  patternProperties: extension,
  properties: common,
  $defs: DEFS,
}
