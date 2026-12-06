// The facades of `@aspec/lint`'s own entries that rule modules import (the TypeScript `aspec lint convert --emit ts`
// writes, and rule modules `aspec-lint.yaml` names): the hook maps their imports to the running linter's modules, so a
// module works where `@aspec/lint` is not installed beside it, and its helpers are the instance that lints.

import { defineRule } from "@aspec/lint-core"
import { createRulesetFunction } from "./create-function.ts"
import { Document, Formats, Ruleset, RulesetValidationError, Spectral, spectralCore } from "./core.ts"
import { installSpectralHooks } from "./hook/install.ts"
import { hosted, spectralKernel } from "./hosted.ts"
import { spectralFormats, spectralFunctions, spectralModules } from "./modules.ts"
import { Json, spectralParsers, Yaml } from "./parsers.ts"
import { spectralRulesets } from "./rulesets.ts"
import { spectralRuntime } from "./runtime.ts"
import { stoplightTypes } from "./stoplight-types.ts"

/** `@aspec/lint/compat`'s members. */
const compatEntry: Readonly<Record<string, unknown>> = {
  createRulesetFunction,
  Document,
  Formats,
  hosted,
  installSpectralHooks,
  Json,
  Ruleset,
  RulesetValidationError,
  Spectral,
  spectralCore,
  spectralFormats,
  spectralFunctions,
  spectralKernel,
  spectralModules,
  spectralParsers,
  spectralRulesets,
  spectralRuntime,
  stoplightTypes,
  Yaml,
}

/** The facades of `@aspec/lint/rule` and `@aspec/lint/compat`. */
export const lintModules: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  "@aspec/lint/rule": { defineRule },
  "@aspec/lint/compat": compatEntry,
}
