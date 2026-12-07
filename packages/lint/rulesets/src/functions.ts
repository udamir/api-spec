// The functions the built-in rulesets name: @api-spec/lint-functions' registries, and the document-schema functions
// (`createDocumentSchemaFunctions`' three factories) built over the rulesets' schemas on first use.

import {
  asyncApiFunctions,
  coreFunctions,
  createAsyncApiDocumentSchema,
  createAsyncApiPayloadValidation,
  createOasDocumentSchema,
  oasFunctions,
  sharedFunctions,
} from "@api-spec/lint-functions"
import type { FunctionRegistry } from "./compile.ts"
import { lazyFunction } from "./lazy.ts"
import { loadAsyncApiSpecs, loadOasSchemas } from "./schemas.ts"

/** Stand-ins that give the functions' names and option validators without loading a schema. */
const NO_OAS_SCHEMAS = { oas2_0: {}, oas3_0: {}, oas3_1: {}, oas3_2: {} }

/** `oasDocumentSchema`, `asyncApiDocumentSchema` and `asyncApiPayloadValidation`, loading their schemas on first use. */
export const documentSchemaFunctions: FunctionRegistry = Object.freeze({
  oasDocumentSchema: lazyFunction(createOasDocumentSchema(NO_OAS_SCHEMAS), async () =>
    createOasDocumentSchema(await loadOasSchemas()),
  ),
  asyncApiDocumentSchema: lazyFunction(createAsyncApiDocumentSchema({}), async () =>
    createAsyncApiDocumentSchema(await loadAsyncApiSpecs()),
  ),
  asyncApiPayloadValidation: lazyFunction(createAsyncApiPayloadValidation({}), async () =>
    createAsyncApiPayloadValidation(await loadAsyncApiSpecs()),
  ),
})

/** Every function the Spectral rulesets name, by Spectral function name. */
export const builtinFunctions: FunctionRegistry = Object.freeze({
  ...coreFunctions,
  ...oasFunctions,
  ...sharedFunctions,
  ...asyncApiFunctions,
  ...documentSchemaFunctions,
})
