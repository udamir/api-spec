// `redoclyRuleset(rules)`: a set of Redocly rules compiled as the `redocly.yaml` `{ extends: [], rules }` would be,
// written in memory: no file is read. For hosts that run a fixed set of Redocly rules on documents they hold (the
// engine stage of `@api-spec/cli`). Results carry the Redocly rule id as `code`.

import { resolve } from "node:path"
import type { LoadedRuleset } from "./definition/compile.ts"
import { loadRuleset } from "./load.ts"

/** The severity of a rule in a `redocly.yaml`. */
export type RedoclyRuleSeverity = "error" | "warn" | "off"

/** The configuration's file name: never read, it names the configuration in its diagnostics. */
const FILE = "/aspec-lint-memory/redocly.yaml"

/**
 * Compiles the Redocly rules `rules` (rule id → severity) without a preset. As in a `redocly.yaml`, an unknown rule id
 * is not run and is named in the ruleset's `notes`; an invalid severity rejects.
 */
export const redoclyRuleset = (rules: Readonly<Record<string, RedoclyRuleSeverity>>): Promise<LoadedRuleset> => {
  const file = resolve(FILE)
  // JSON is YAML: rule ids need no quoting rules of their own
  const text = `${JSON.stringify({ extends: [], rules })}\n`
  const readFile = (path: string): Promise<string> => {
    // defensive: the configuration names no other file (no `extends`, plugins or `apis`), so nothing else is read
    /* v8 ignore next */
    if (path !== file) return Promise.reject(new Error(`${path}: an in-memory configuration reads no file`))
    return Promise.resolve(text)
  }
  return loadRuleset(file, { io: { readFile } })
}
