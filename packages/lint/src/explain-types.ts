// The public view of `explain` (entry `.`): a rule of the native catalog and how a configuration sets it. Types only.

/** One option of a rule. */
export interface RuleOption {
  /** The option's name. */
  readonly name: string
  /** The type of its value (`boolean`, `string`, `number`, `integer`, `string-list`). */
  readonly type: string
  /** The value without configuration. */
  readonly default: unknown
  /** One line: what the option changes. */
  readonly summary: string
  /** The allowed values of a string option or of a list's items; null for any. */
  readonly values: readonly string[] | null
}

/** One entry of a configuration file that sets the rule: an `extends` entry of a preset that has it, or a setting. */
export interface RuleSetting {
  /** The configuration file. */
  readonly file: string
  /** Where in the file, as a JSON pointer (`/extends/0`, `/rules/operation-summary`, `/overrides/1/rules/…`). */
  readonly pointer: string
  /** The preset an `extends` entry names; null for a setting. */
  readonly preset: string | null
  /** The severity a setting gives (`off` disables the rule); null for an `extends` entry or a setting of options only. */
  readonly severity: string | null
  /** The options a setting gives; null without. */
  readonly options: Readonly<Record<string, unknown>> | null
  /** True for a setting of `apis` or `overrides`: it applies to some documents only. */
  readonly scoped: boolean
}

/** How the configuration `explain` was given (or found) sets the rule. */
export interface RuleConfiguration {
  /**
   * `default`: no configuration (`aspec:recommended`); `builtin`: a built-in ruleset by name; `files`: the given or
   * discovered configuration files.
   */
  readonly kind: "default" | "builtin" | "files"
  /** The built-in ruleset, or the configuration files. */
  readonly sources: readonly string[]
  /** The rule's severity for documents no scoped setting changes: `error`, `warn`, `info`, `hint`, or `off`. */
  readonly severity: string
  /** The rule's options for those documents (the defaults with the configuration's options over them). */
  readonly options: Readonly<Record<string, unknown>>
  /** Every entry of the configuration files that sets the rule, in file order; empty for a built-in ruleset. */
  readonly settings: readonly RuleSetting[]
}

/**
 * A rule of the native catalog. Sealed (made by `explain` only): new members are minor (extension point, design
 * §16.4.8). String sets (`category`, `families`, `versions`, `presets`) are open: new values are minor.
 */
export interface RuleExplanation {
  /** The rule's id. */
  readonly id: string
  /** One line: what the rule checks. */
  readonly summary: string
  /** The category (`spec`, `refs`, `docs`, `naming`, `design`, `security`). */
  readonly category: string
  /** The opt-in pack the rule belongs to (`security`); null for none. */
  readonly pack: string | null
  /** The API types the rule runs on (`openapi`, `asyncapi`, `arazzo`, `graphapi`, `protoapi`). */
  readonly families: readonly string[]
  /** The specification versions the rule runs on (`oas3_1`, `async3`, `arazzo1`, `graphapi`, `protoapi`, …). */
  readonly versions: readonly string[]
  /** The presets that run the rule (`aspec:recommended`, …). */
  readonly presets: readonly string[]
  /** The rule's default severity: `error` or `warn`. */
  readonly severity: string
  /** The rule's options with their defaults. */
  readonly options: readonly RuleOption[]
  /** How the configuration explained sets the rule. */
  readonly configuration: RuleConfiguration
  /** The rule's page of the generated documentation, relative to the package. */
  readonly documentation: string
}

/** What `explain` found for an id. Sealed (made by `explain` only): new members are minor. */
export interface Explanation {
  /** The id as asked. */
  readonly query: string
  /** The rule of the native catalog with that id; empty when the id is only a rule of the configuration. */
  readonly rules: readonly RuleExplanation[]
  /** The configuration's own rules of that name (not catalog rules), with the file that defines each. */
  readonly custom: readonly { readonly name: string; readonly layer: string }[]
}
