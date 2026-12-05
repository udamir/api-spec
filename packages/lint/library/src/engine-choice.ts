// `engine` (design chapter 16 §16.6.1): which engine runs native rules. `model` (the default) crawls the model with
// every rule's v1 `check`; `tree` runs every rule on the tree engine's walk (its tree-rule port, else `check` through the
// v1 adapter); `auto` routes per rule: the tree engine, except rules that keep the model crawl (`route: "model"`).

import { AspecLintError } from "@aspec/lint-core"

export type EngineChoice = "model" | "tree" | "auto"

export const ENGINES: readonly EngineChoice[] = ["model", "tree", "auto"]

export const isEngine = (value: unknown): value is EngineChoice => ENGINES.some((engine) => engine === value)

/** Throws `AspecLintError("unsupported-input")` for an `engine` option that is not an engine. */
export const checkEngine = (value: unknown): void => {
  if (value !== undefined && !isEngine(value))
    throw new AspecLintError("unsupported-input", `Unknown engine ${JSON.stringify(value)} (${ENGINES.join(", ")})`)
}
