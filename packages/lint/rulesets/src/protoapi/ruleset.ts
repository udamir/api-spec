// aspec:protoapi: buf lint's rules (buf v1.75.0) over ProtoAPI documents, one rule per buf rule ID with the
// functions of @api-spec/lint-functions (`src/proto`). Rules are named `protoapi-<id in kebab case>` and carry the buf ID as
// an alias (comment ignores and `ignore_only` name it), the categories of the config version, and buf's defaults.

import { defineRule, type NativeRule, type NativeRuleContext, type Rule } from "@api-spec/lint-core"
import { BUF_LINT_RULES, BUF_TREE_RULES, runBufFunction, type BufRuleSpec } from "@api-spec/lint-functions"
import { protoapi } from "@api-spec/lint-model"
import type { BuiltinRuleset } from "../types.ts"
import { bufOptions, type BufLintConfig, DEFAULT_BUF_CONFIG, ignoreOnlyByRule, selectedRules } from "./config.ts"
import { kept } from "./ignore.ts"

/** The rule name of a buf rule ID: `FIELD_LOWER_SNAKE_CASE` → `protoapi-field-lower-snake-case`. */
export const protoapiRuleName = (id: string): string => `protoapi-${id.toLowerCase().replaceAll("_", "-")}`

const DOCUMENTATION = "https://buf.build/docs/lint/rules/"

interface Selection {
  readonly config: BufLintConfig
  readonly enabled: ReadonlySet<string>
  readonly ignoreOnly: ReadonlyMap<string, readonly string[]>
  readonly options: Readonly<Record<string, unknown>>
}

const ON_DOCUMENT: readonly string[] = ["proto:Document"]
const FAMILIES: NativeRule["families"] = ["protoapi"]

/**
 * The v1 check of a buf rule: its function at the document root, results in ignored files dropped (the model engine
 * runs it: the oracle of the tree-rule port, until T7).
 */
const v1Check =
  (fn: NonNullable<BufRuleSpec["function"]>, ignore: readonly string[], options: Readonly<Record<string, unknown>>) =>
  (node: { readonly value: unknown }, context: NativeRuleContext): void => {
    const results = runBufFunction(fn, node.value, options, context.document)
    for (const result of kept(results, node.value, ignore))
      // every buf function result has a path
      /* v8 ignore next */
      context.report({ message: result.message, path: result.path ?? [] })
  }

/**
 * A buf rule as a native rule on the ProtoAPI document (design chapter 16 §16.6.5, stage T6): the tree engine runs its
 * port (`tree`) in the one walk of the kind tree under `engine: "tree"`; `engine: "auto"` keeps the buf rules on the
 * document route (`route: "document"`): their functions run at the document node and share one index per document
 * (`protoIndex`), which is faster than the ports on the tree engine (googleapis 653 against 821 ms at T6, 595 against
 * 637 ms after the engine follow-up); they move once the tree engine beats it (STATUS, stages T6 and P-engine).
 */
const protoapiRule = (
  spec: BufRuleSpec,
  fn: NonNullable<BufRuleSpec["function"]>,
  selection: Selection,
): NativeRule => {
  const inVersion = spec.versions[selection.config.version]
  const ignore = [...(selection.config.ignore ?? []), ...(selection.ignoreOnly.get(spec.id) ?? [])]
  const name = protoapiRuleName(spec.id)
  const port = BUF_TREE_RULES[spec.id]
  return {
    type: "native",
    name,
    description: spec.purpose,
    message: "{{error}}",
    severity: 0,
    enabled: selection.enabled.has(spec.id),
    recommended: inVersion?.default === true,
    formats: [protoapi],
    documentationUrl: `${DOCUMENTATION}#${spec.id.toLowerCase()}`,
    aliases: [spec.id],
    categories: inVersion?.categories ?? [],
    on: ON_DOCUMENT,
    needs: "raw",
    options: selection.options,
    families: FAMILIES,
    route: "document",
    check: v1Check(fn, ignore, selection.options),
    // every implemented buf rule has a port (`BUF_TREE_RULES`; the table test checks it)
    /* v8 ignore next */
    ...(port === undefined ? {} : { tree: defineRule({ ...port(ignore), id: name }) }),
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
 * `aspec:protoapi` configured by a module's `buf.yaml` lint section (adapters' `BufLintConfig`): every implemented
 * buf rule, enabled when `use` minus `except` selects it (buf's defaults for the version when `use` is absent, v1
 * without a config), with the config's options; `ignore` and `ignore_only` drop results in the listed files and
 * directories. `allow_comment_ignores` is applied by the adapters, which read the comment directives. Throws
 * `AspecLintError("ruleset-invalid")` for an unknown rule or category.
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
    name: "aspec:protoapi",
    documentationUrl: DOCUMENTATION,
    aliases: {},
    rules,
    formats: [protoapi],
    parserOptions: { duplicateKeys: 0, incompatibleValues: 0 },
    locationOverrides: [],
  }
}
