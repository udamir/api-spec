// The facade modules by the specifier they replace.

import { coreFunctions } from "@api-spec/lint-functions"
import {
  aas2,
  aas2_0,
  aas2_1,
  aas2_2,
  aas2_3,
  aas2_4,
  aas2_5,
  aas2_6,
  aas3,
  aas3_0,
  aas3_1,
  arazzo1_0,
  asyncApi2,
  asyncapi2,
  detectDialect,
  extractDraftVersion,
  jsonSchema,
  jsonSchemaDraft2019_09,
  jsonSchemaDraft2020_12,
  jsonSchemaDraft4,
  jsonSchemaDraft6,
  jsonSchemaDraft7,
  jsonSchemaLoose,
  oas2,
  oas3,
  oas3_0,
  oas3_1,
  oas3_2,
} from "@api-spec/lint-model"
import { spectralCore } from "./core.ts"
import { spectralParsers } from "./parsers.ts"
import { spectralRulesets } from "./rulesets.ts"
import { spectralRuntime } from "./runtime.ts"
import { stoplightTypes } from "./stoplight-types.ts"

/** `@stoplight/spectral-formats` 1.9.0: every format under its name, and the dialect helpers. */
export const spectralFormats = {
  oas2,
  oas3,
  oas3_0,
  oas3_1,
  oas3_2,
  aas2,
  aas3,
  asyncApi2,
  asyncapi2,
  aas2_0,
  aas2_1,
  aas2_2,
  aas2_3,
  aas2_4,
  aas2_5,
  aas2_6,
  aas3_0,
  aas3_1,
  jsonSchema,
  jsonSchemaLoose,
  jsonSchemaDraft4,
  jsonSchemaDraft6,
  jsonSchemaDraft7,
  jsonSchemaDraft2019_09,
  jsonSchemaDraft2020_12,
  extractDraftVersion,
  detectDialect,
  arazzo1_0,
}

/** `@stoplight/spectral-functions` 1.11.1: the 13 core functions of `@api-spec/lint-functions`. */
export const spectralFunctions: Readonly<Record<string, unknown>> = coreFunctions

/** Every facade by the specifier the hook maps to it. */
export const spectralModules: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  "@stoplight/spectral-core": spectralCore,
  "@stoplight/spectral-functions": spectralFunctions,
  "@stoplight/spectral-formats": spectralFormats,
  "@stoplight/spectral-rulesets": spectralRulesets,
  "@stoplight/spectral-parsers": spectralParsers,
  "@stoplight/spectral-runtime": spectralRuntime,
  "@stoplight/types": stoplightTypes,
}
