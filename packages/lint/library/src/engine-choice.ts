// `engine` (design chapter 16 §16.6.1): how native and Spectral rules are routed. Native rules always run on the tree
// engine (the model crawl is gone since stage T7): `auto` (the default) runs each as its tree-rule port, else its v1
// `check` through the adapter, and the buf rules at the document node (`route: "document"`); `tree` runs every rule's
// port, and the Spectral rules whose every `given` is certified on the tree route; the other choices run Spectral
// rules on the query automaton (measured faster for them); `fallback` routes native rules as `auto`.

import { AspecLintError } from "@api-spec/lint-core"

export type EngineChoice = "tree" | "auto" | "fallback"

export const ENGINES: readonly EngineChoice[] = ["tree", "auto", "fallback"]

export const isEngine = (value: unknown): value is EngineChoice => ENGINES.some((engine) => engine === value)

/** Throws `AspecLintError("unsupported-input")` for an `engine` option that is not an engine. */
export const checkEngine = (value: unknown): void => {
  if (value !== undefined && !isEngine(value))
    throw new AspecLintError("unsupported-input", `Unknown engine ${JSON.stringify(value)} (${ENGINES.join(", ")})`)
}
