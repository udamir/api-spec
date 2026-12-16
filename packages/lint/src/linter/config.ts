// `aspec lint config print` (design 14 §14.5 step 7): the native configuration a linter with these options would use
// (the given ruleset, else the discovered file), described per catalog rule. Undefined when no native configuration
// applies (the built-in rulesets, or configuration files only other tools read).

import { describeConfiguration, type ConfigReport } from "../config/index.ts"
import { discoverChoice, loadChoice } from "./select.ts"
import type { LintOptions } from "./types.ts"

/** What the native configuration of `options` sets, per catalog rule; undefined without one. */
export const configReport = async (options: LintOptions): Promise<ConfigReport | undefined> => {
  const choice = await (options.ruleset === undefined ? discoverChoice(options) : loadChoice(options.ruleset, options))
  if (choice === undefined || choice.kind !== "loaded") return undefined
  return describeConfiguration(choice.loaded)
}
