// `buf.yaml` as the configuration of `aspec:protoapi` (design 04 §4.4): each module of the file (one for v1 and
// v1beta1, one per `modules` entry for v2) gets the protoapi ruleset of its lint section.

import { resolve } from "node:path"
import { AspecLintError, errorMessage, type Ruleset } from "@api-spec/lint-core"
import { readBufYaml, type BufLintConfig } from "@api-spec/lint-adapters"
import { rulesetsModule } from "./builtins.ts"
import { defaultIO, type LoaderIO } from "./io.ts"

export interface BufModuleRuleset {
  /** The module directory, relative to the `buf.yaml` directory (`.` for the file's own directory). */
  readonly path: string
  /** The module's lint section. */
  readonly lint: BufLintConfig | undefined
  /** The protoapi ruleset of the module; `files` are the import paths of the module's own files (buf's targets). */
  rulesetFor(files?: readonly string[]): Ruleset
}

/** The protoapi rulesets of the modules a `buf.yaml` configures. */
export const loadBufRulesets = async (
  file: string,
  options: { readonly io?: Partial<LoaderIO> } = {},
): Promise<BufModuleRuleset[]> => {
  const read = options.io?.readFile ?? defaultIO.readFile
  const source = resolve(file)
  let text: string
  try {
    text = await read(source)
  } catch (error) {
    throw new AspecLintError("ruleset-not-found", errorMessage(error), { cause: error })
  }
  const { protoapiRulesetFor } = await rulesetsModule()
  return readBufYaml(text, source).map((module) => {
    const byFiles = new Map<string, Ruleset>()
    return {
      path: module.path,
      lint: module.lint,
      rulesetFor(files) {
        const key = JSON.stringify(files ?? null)
        const cached = byFiles.get(key)
        if (cached !== undefined) return cached
        const ruleset =
          files === undefined ? protoapiRulesetFor(module.lint) : protoapiRulesetFor(module.lint, { files })
        byFiles.set(key, ruleset)
        return ruleset
      },
    }
  })
}
