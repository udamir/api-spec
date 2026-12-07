// The Spectral implementations of the `spectral:*` presets: Spectral's `oas`, `asyncapi` and `arazzo` rulesets of
// spectral-rulesets 1.23.1 compiled from their definitions (`spectral:arazzo` on first use, D-67). The catalog's
// Spectral profile runs their rules (`spectralImplementation`).

import { arazzoRuleset } from "../spectral/arazzo/ruleset.ts"
import { ASYNCAPI_DEFINITION } from "../spectral/asyncapi/definition.ts"
import { compileBuiltinRuleset } from "./compile.ts"
import { builtinFunctions } from "./functions.ts"
import { OAS_DEFINITION } from "../spectral/oas/definition.ts"
import type { BuiltinRuleset, RulesetDefinition } from "./types.ts"
import { FORMAT_WORLDS } from "./worlds.ts"

/** The Spectral rulesets that are catalog presets. */
export type SpectralPresetName = "spectral:oas" | "spectral:asyncapi" | "spectral:arazzo"

const compile = (name: string, definition: RulesetDefinition): BuiltinRuleset =>
  compileBuiltinRuleset({ name, definition, functions: builtinFunctions, worlds: FORMAT_WORLDS })

/** The Spectral implementation of `spectral:oas`: Spectral's `oas` ruleset of spectral-rulesets 1.23.1 compiled. */
export const oasRuleset: BuiltinRuleset = compile("spectral:oas", OAS_DEFINITION)

/** The Spectral implementation of `spectral:asyncapi`: Spectral's `asyncapi` ruleset of spectral-rulesets 1.23.1. */
export const asyncApiRuleset: BuiltinRuleset = compile("spectral:asyncapi", ASYNCAPI_DEFINITION)

/** The Spectral implementation of each preset (`spectral:arazzo`'s compiled on first use). */
export const SPECTRAL_IMPLEMENTATIONS: Readonly<Record<SpectralPresetName, () => BuiltinRuleset>> = {
  "spectral:oas": () => oasRuleset,
  "spectral:asyncapi": () => asyncApiRuleset,
  "spectral:arazzo": arazzoRuleset,
}
