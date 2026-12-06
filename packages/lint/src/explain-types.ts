// The public view of `explain` (entry `.`): what a library caller may rely on of a rule's explanation. The command
// `aspec lint explain` prints more (the catalog's provenance and every configuration file's setting), which stays
// internal. Types only.

/** One option of a rule's native implementation. */
export interface RuleOption {
  /** The option's name. */
  readonly name: string
  /** The native default (`aspec:recommended`, `aspec:all` and the canonical id without options use it). */
  readonly default: unknown
  /** What a value must be (`a boolean`, `an array of strings`, `"root" or "all"`, …). */
  readonly expected: string
}

/** Where the rule's setting comes from in the configuration `explain` was given (or found). */
export interface RuleConfigurationSource {
  /**
   * `default`: no configuration (`aspec:recommended`; protobuf modules `aspec:protoapi`); `builtin`: a built-in ruleset
   * by name; `files`: the given or discovered configuration files.
   */
  readonly kind: "default" | "builtin" | "files"
  /** The built-in ruleset, or the configuration files (highest precedence first). */
  readonly sources: readonly string[]
}

/**
 * One catalog rule an id names. Sealed (made by `explain` only): new members are minor (extension point, design
 * §16.4.8). String sets (`category`, `versions`, `writtenAs`) are open: new values are minor.
 */
export interface RuleExplanation {
  /** The canonical id. */
  readonly id: string
  /** One line: what the rule checks. */
  readonly summary: string
  /** The catalog category (`operations`, `schemas`, `security`, …). */
  readonly category: string
  /** The specification versions the rule applies to (`oas3_1`, `async3`, `arazzo1`, `proto`, `graphapi`, …). */
  readonly versions: readonly string[]
  /** The options as the catalog describes them (prose); null without options. */
  readonly options: string | null
  /** The vendors whose rule id the query is (`spectral`, `redocly`, `vacuum`, `buf`, …); empty for the canonical id. */
  readonly writtenAs: readonly string[]
  /** The native implementation's options with their defaults and expected values. */
  readonly nativeOptions: readonly RuleOption[]
  /** Where the configuration explained sets the rule. */
  readonly configuration: RuleConfigurationSource
  /** The rule's page of the generated documentation, relative to the package's repository root. */
  readonly documentation: string
}

/** What `explain` found for an id. Sealed (made by `explain` only): new members are minor. */
export interface Explanation {
  /** The id as asked. */
  readonly query: string
  /** The catalog rules the id names (several for a vendor id that covers several rules). */
  readonly rules: readonly RuleExplanation[]
  /** The configuration's own rules of that name (not catalog rules), with the file that defines each. */
  readonly custom: readonly { readonly name: string; readonly layer: string }[]
}
