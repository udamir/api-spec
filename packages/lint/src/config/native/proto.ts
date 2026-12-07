// `fast-lint.yaml` on protobuf modules (design 14 §14.5: `buf.yaml` is a layer per module): the module's protoapi
// ruleset is the base; the configuration's declarative rules are added and its settings applied on top, so a setting
// in `fast-lint.yaml` (by `protoapi-*` name, or by a buf id through the catalog) wins over the module's `buf.yaml`.
// Settings that come from what the configuration extends (`extends: spectral:oas`) name no protobuf rule.

import { setOwn, type Format, type Rule, type Ruleset } from "../../core/index.ts"
import { withSetting } from "./build.ts"
import type { Operation } from "./collect.ts"

export interface ProtoInput {
  /** The module's ruleset (its `buf.yaml`, or buf's defaults). */
  readonly base: Ruleset
  /** The configuration's IR for the module (its declarative rules). */
  readonly own: Ruleset
  /** The settings that apply, in order. */
  readonly operations: readonly Operation[]
  /** The protobuf rule names a catalog id or alias names (empty without a catalog). */
  readonly protoNames?: ((name: string) => readonly string[]) | undefined
}

/** The rules a setting changes in the module's rules: the rule of its name, else the rules its catalog id names. */
const rulesOf = (name: string, rules: Readonly<Record<string, Rule>>, input: ProtoInput): Rule[] => {
  const names = Object.hasOwn(rules, name) ? [name] : (input.protoNames?.(name) ?? [])
  return names.flatMap((item) => {
    const rule = rules[item]
    return rule === undefined ? [] : [rule]
  })
}

/** The module's ruleset with the configuration's declarative rules and settings. */
export const protoRuleset = (input: ProtoInput): Ruleset => {
  const rules: Record<string, Rule> = { ...input.base.rules }
  for (const rule of Object.values(input.own.rules)) if (rule.type === "native") setOwn(rules, rule.name, rule)
  for (const operation of input.operations)
    if (operation.kind === "set")
      for (const rule of rulesOf(operation.name, rules, input)) rules[rule.name] = withSetting(rule, operation.value)
  const formats = new Set<Format>([...input.base.formats, ...input.own.formats])
  return { ...input.base, rules, formats: [...formats] }
}
