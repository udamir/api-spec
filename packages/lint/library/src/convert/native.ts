// `aspec lint convert` of aspec lint's own configurations: an `aspec-lint.yaml` (its declarative rules are already tree
// rules or kind rules of the tree engine) and a `buf.yaml` (the configuration of the catalog's protoapi rules by buf
// id) stay as they are; the report lists each rule as exact.

import { readFile } from "node:fs/promises"
import { basename, relative } from "node:path"
import type { Rule } from "@api-spec/lint-core"
import { loadBufRulesets, loadRuleset } from "@api-spec/lint-loader"
import type { ConvertResult, RuleConversion } from "./types.ts"

/** The rules a configuration enables: an `aspec-lint.yaml`'s, or those of each module of a `buf.yaml`. */
const rulesOf = async (file: string, buf: boolean): Promise<Rule[]> => {
  if (!buf) return Object.values((await loadRuleset(file)).ruleset.rules)
  const modules = await loadBufRulesets(file)
  const rules = new Map<string, Rule>()
  for (const module of modules) for (const rule of Object.values(module.rulesetFor().rules)) rules.set(rule.name, rule)
  return [...rules.values()]
}

/** The rules of an `aspec-lint.yaml` or `buf.yaml`, unchanged. */
export const convertNative = async (file: string, cwd: string): Promise<ConvertResult> => {
  const buf = basename(file) === "buf.yaml"
  const source = relative(cwd, file)
  const rules = (await rulesOf(file, buf))
    .filter((rule) => rule.enabled !== false && rule.severity !== -1)
    .map((rule): RuleConversion => {
      const declarative = rule.type === "native" && rule.canonical === undefined && !buf
      return {
        rule: rule.code ?? rule.name,
        source,
        route: declarative ? "tree" : "catalog",
        fidelity: "exact",
        output: `${source} (unchanged)`,
      }
    })
  return {
    file,
    text: await readFile(file, "utf8"),
    sources: [{ file, dialect: buf ? "buf" : "native" }],
    rules,
    definitions: {},
    targets: [],
    notes: [],
  }
}
