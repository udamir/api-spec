// `engine` (design chapter 16, stage T0): which engine runs native rules. `model` (the default) crawls the model;
// `tree` runs them through the v1 adapter on the tree engine's walk; `auto` picks the tree engine for tree rules and
// the model for v1 native rules (today: the model, so `auto` changes no result).

import { AspecLintError } from "@aspec/lint-core"

export type EngineChoice = "model" | "tree" | "auto"

export const ENGINES: readonly EngineChoice[] = ["model", "tree", "auto"]

export const isEngine = (value: unknown): value is EngineChoice => ENGINES.some((engine) => engine === value)

/** Throws `AspecLintError("unsupported-input")` for an `engine` option that is not an engine. */
export const checkEngine = (value: unknown): void => {
  if (value !== undefined && !isEngine(value))
    throw new AspecLintError("unsupported-input", `Unknown engine ${JSON.stringify(value)} (${ENGINES.join(", ")})`)
}
