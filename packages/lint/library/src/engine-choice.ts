// `engine` (design chapter 16 §16.6.1): which engine runs native rules. `auto` (the default since stage T1) routes per
// rule: the tree engine's walk (a rule's tree-rule port, else its v1 `check` through the adapter), except rules that keep
// the model crawl (`route: "model"`); `model` crawls the model with every rule's v1 `check` (the escape hatch); `tree`
// runs every rule on the tree engine, and the Spectral rules whose every `given` is certified on the tree route; the
// other choices run Spectral rules on the query automaton (measured faster for them); `fallback` routes native rules as
// `auto`.

import { AspecLintError } from "@aspec/lint-core"

export type EngineChoice = "model" | "tree" | "auto" | "fallback"

export const ENGINES: readonly EngineChoice[] = ["model", "tree", "auto", "fallback"]

export const isEngine = (value: unknown): value is EngineChoice => ENGINES.some((engine) => engine === value)

/** Throws `AspecLintError("unsupported-input")` for an `engine` option that is not an engine. */
export const checkEngine = (value: unknown): void => {
  if (value !== undefined && !isEngine(value))
    throw new AspecLintError("unsupported-input", `Unknown engine ${JSON.stringify(value)} (${ENGINES.join(", ")})`)
}
