// fast-lint:protoapi: buf lint's rules (buf v1.75.0) over ProtoAPI documents, one rule per buf rule ID with the
// functions of @fast-lint/functions (`src/proto`). Rules are named `protoapi-<id in kebab case>` and carry the buf ID as
// an alias (comment ignores and `ignore_only` name it), the categories of the config version, and buf's defaults.

import type { Rule, SpectralRule } from "@fast-lint/core"
import { BUF_LINT_RULES, type BufRuleSpec } from "@fast-lint/functions"
import { protoapi } from "@fast-lint/model"
import type { BuiltinRuleset } from "../types.ts"
import { bufOptions, type BufLintConfig, DEFAULT_BUF_CONFIG, ignoreOnlyByRule, selectedRules } from "./config.ts"
import { ignoring } from "./ignore.ts"

/** The rule name of a buf rule ID: `FIELD_LOWER_SNAKE_CASE` → `protoapi-field-lower-snake-case`. */
export const protoapiRuleName = (id: string): string => `protoapi-${id.toLowerCase().replaceAll("_", "-")}`

const DOCUMENTATION = "https://buf.build/docs/lint/rules/"

/** The export name of a buf rule's function in @fast-lint/functions: `FIELD_LOWER_SNAKE_CASE` → `bufFieldLowerSnakeCase`. */
export const bufFunctionName = (id: string): string =>
  `buf${id
    .toLowerCase()
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join("")}`

interface Selection {
  readonly config: BufLintConfig
  readonly enabled: ReadonlySet<string>
  readonly ignoreOnly: ReadonlyMap<string, readonly string[]>
  readonly options: Readonly<Record<string, unknown>>
}

const protoapiRule = (
  spec: BufRuleSpec,
  fn: NonNullable<BufRuleSpec["function"]>,
  selection: Selection,
): SpectralRule => {
  const inVersion = spec.versions[selection.config.version]
  const paths = [...(selection.config.ignore ?? []), ...(selection.ignoreOnly.get(spec.id) ?? [])]
  return {
    type: "spectral",
    name: protoapiRuleName(spec.id),
    description: spec.purpose,
    message: "{{error}}",
    severity: 0,
    enabled: selection.enabled.has(spec.id),
    recommended: inVersion?.default === true,
    formats: [protoapi],
    documentationUrl: `${DOCUMENTATION}#${spec.id.toLowerCase()}`,
    aliases: [spec.id],
    categories: inVersion?.categories ?? [],
    given: [{ formats: null, expressions: ["$"] }],
    // oxlint-disable-next-line unicorn/no-thenable -- the IR names the clauses `then`, as Spectral does
    then: [
      { function: ignoring(fn, paths), functionName: bufFunctionName(spec.id), functionOptions: selection.options },
    ],
    resolved: false,
  }
}

export interface ProtoapiOptions {
  /**
   * Import paths of the module's own files (the buf functions' `files` option): the rules that compare files (same
   * package, same directory, unique request types, import cycles) look only at them. Default: every file the ProtoAPI
   * document does not mark `bundled`.
   */
  readonly files?: readonly string[]
}

/**
 * `fast-lint:protoapi` configured by a module's `buf.yaml` lint section (adapters' `BufLintConfig`): every implemented
 * buf rule, enabled when `use` minus `except` selects it (buf's defaults for the version when `use` is absent, v1
 * without a config), with the config's options; `ignore` and `ignore_only` drop results in the listed files and
 * directories. `allow_comment_ignores` is applied by the adapters, which read the comment directives. Throws
 * `FastLintError("ruleset-invalid")` for an unknown rule or category.
 */
export const protoapiRulesetFor = (
  config: BufLintConfig | undefined,
  options: ProtoapiOptions = {},
): BuiltinRuleset => {
  const actual = config ?? DEFAULT_BUF_CONFIG
  const selection: Selection = {
    config: actual,
    enabled: selectedRules(actual),
    ignoreOnly: ignoreOnlyByRule(actual),
    options: bufOptions(actual, options.files),
  }
  const rules: Record<string, Rule> = {}
  for (const spec of Object.values(BUF_LINT_RULES)) {
    if (spec.function !== null) rules[protoapiRuleName(spec.id)] = protoapiRule(spec, spec.function, selection)
  }
  return {
    name: "fast-lint:protoapi",
    documentationUrl: DOCUMENTATION,
    aliases: {},
    rules,
    formats: [protoapi],
    parserOptions: { duplicateKeys: 0, incompatibleValues: 0 },
    locationOverrides: [],
  }
}
