// `fast-lint config print` (design 14 §14.5 step 7): the configuration a linter with these options would use (the given
// ruleset, else the discovered files), described per catalog rule: the winning setting, how it won, and every file's
// setting. Undefined when no configuration file applies (the built-in rulesets, or a `buf.yaml`).

import { describeConfiguration, type ConfigReport } from "@api-spec/lint-loader"
import { discoverChoice, loadChoice } from "./select.ts"
import type { LintOptions } from "./types.ts"

/** What the configuration of `options` sets, per catalog rule and file; undefined without a configuration file. */
export const configReport = async (options: LintOptions): Promise<ConfigReport | undefined> => {
  const choice = await (options.ruleset === undefined ? discoverChoice(options) : loadChoice(options.ruleset, options))
  if (choice === undefined || choice.kind !== "loaded") return undefined
  return describeConfiguration(choice.loaded, options.loader)
}
