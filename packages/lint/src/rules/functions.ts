// Public API of src/rules: Spectral's core functions and the OpenAPI and AsyncAPI ruleset functions,
// with registries by Spectral function name, and the buf lint functions over ProtoAPI documents.

import type { RuleFunction } from "../core/index.ts"
import {
  asyncApi2ChannelServers,
  asyncApi2MessageIdUniqueness,
  asyncApi2OperationIdUniqueness,
  asyncApiChannelParameters,
} from "./spectral/asyncapi/checks.ts"
import { createAsyncApiDocumentSchema } from "./spectral/asyncapi/document-schema.ts"
import {
  asyncApi2MessageExamplesValidation,
  asyncApiSchemaValidation,
  createAsyncApiPayloadValidation,
} from "./spectral/asyncapi/schema-functions.ts"
import { asyncApiSecurity } from "./spectral/asyncapi/security.ts"
import type { AsyncApiSpecs } from "./spectral/asyncapi/specs.ts"
import { alphabetical } from "./spectral/core/alphabetical.ts"
import { defined, falsy, truthy, undefined as undefinedFunction } from "./spectral/core/basic.ts"
import { casing } from "./spectral/core/casing.ts"
import { enumeration } from "./spectral/core/enumeration.ts"
import { length } from "./spectral/core/length.ts"
import { or, xor } from "./spectral/core/or-xor.ts"
import { pattern } from "./spectral/core/pattern.ts"
import { schema } from "./spectral/core/schema.ts"
import { unreferencedReusableObject } from "./spectral/core/unreferenced.ts"
import { createOasDocumentSchema, type OasDocumentSchemas } from "./spectral/oas/document-schema.ts"
import { oasDiscriminator, refSiblings, typedEnum } from "./spectral/oas/schema-checks.ts"
import { oasSecurityDefined, oasTagDefined, oasUnusedComponent } from "./spectral/oas/document-checks.ts"
import { oasExample } from "./spectral/oas/example.ts"
import { oasSchema } from "./spectral/oas/oas-schema.ts"
import {
  oasOpFormDataConsumeCheck,
  oasOpIdUnique,
  oasOpParams,
  oasOpSuccessResponse,
} from "./spectral/oas/operation-checks.ts"
import { oasPathParam } from "./spectral/oas/path-param.ts"
import { serverVariables } from "./spectral/shared/server-variables.ts"
import { uniquenessTags } from "./spectral/shared/uniqueness-tags.ts"

export {
  alphabetical,
  asyncApi2ChannelServers,
  asyncApi2MessageExamplesValidation,
  asyncApi2MessageIdUniqueness,
  asyncApi2OperationIdUniqueness,
  asyncApiChannelParameters,
  asyncApiSchemaValidation,
  asyncApiSecurity,
  casing,
  createAsyncApiDocumentSchema,
  createAsyncApiPayloadValidation,
  createOasDocumentSchema,
  defined,
  enumeration,
  falsy,
  length,
  oasDiscriminator,
  oasExample,
  oasOpFormDataConsumeCheck,
  oasOpIdUnique,
  oasOpParams,
  oasOpSuccessResponse,
  oasPathParam,
  oasSchema,
  oasSecurityDefined,
  oasTagDefined,
  oasUnusedComponent,
  or,
  pattern,
  refSiblings,
  schema,
  serverVariables,
  truthy,
  typedEnum,
  undefinedFunction as undefined,
  uniquenessTags,
  unreferencedReusableObject,
  xor,
}
export type { AsyncApiSpecs, OasDocumentSchemas }
export type { SchemaOptions } from "./spectral/core/schema.ts"
export { prepareAsyncApiResults } from "./spectral/asyncapi/document-schema.ts"
export { mergeTraits } from "./spectral/asyncapi/merge-traits.ts"
export {
  ANY_INPUT,
  checked,
  defineFunction,
  invalidOptions,
  LAST_SEGMENT,
  PATH_INDEPENDENT,
  type Checked,
  type FunctionSpec,
  type Implementation,
} from "./spectral/define/define.ts"
export { FunctionOptionsError } from "./spectral/define/options-error.ts"
export { printValue } from "./spectral/print.ts"
export * from "./buf/index.ts"
export type { LiteError, LiteNode, LiteSchema } from "./spectral/schema-lite/types.ts"

type Registry = Readonly<Record<string, RuleFunction>>

/** @stoplight/spectral-functions 1.11.1, by name. */
export const coreFunctions: Registry = Object.freeze({
  alphabetical,
  casing,
  defined,
  enumeration,
  falsy,
  length,
  or,
  pattern,
  schema,
  truthy,
  undefined: undefinedFunction,
  unreferencedReusableObject,
  xor,
})

/** The OpenAPI functions of @stoplight/spectral-rulesets 1.23.1 (`oasDocumentSchema`: `createOasDocumentSchema`). */
export const oasFunctions: Registry = Object.freeze({
  oasDiscriminator,
  oasExample,
  oasOpFormDataConsumeCheck,
  oasOpIdUnique,
  oasOpParams,
  oasOpSuccessResponse,
  oasPathParam,
  oasSchema,
  oasSecurityDefined,
  oasTagDefined,
  oasUnusedComponent,
  refSiblings,
  typedEnum,
})

/** The functions spectral-rulesets shares between its OpenAPI and AsyncAPI rulesets. */
export const sharedFunctions: Registry = Object.freeze({ serverVariables, uniquenessTags })

/** The AsyncAPI functions of @stoplight/spectral-rulesets 1.23.1 (the schema-bound ones: `createDocumentSchemaFunctions`). */
export const asyncApiFunctions: Registry = Object.freeze({
  asyncApi2ChannelServers,
  asyncApi2MessageExamplesValidation,
  asyncApi2MessageIdUniqueness,
  asyncApi2OperationIdUniqueness,
  asyncApiChannelParameters,
  asyncApiSchemaValidation,
  asyncApiSecurity,
})

/** The functions bound to document schemas, built over the rulesets' schemas. */
export const createDocumentSchemaFunctions = (schemas: {
  readonly oas: OasDocumentSchemas
  readonly asyncapi: AsyncApiSpecs
}): Registry =>
  Object.freeze({
    oasDocumentSchema: createOasDocumentSchema(schemas.oas),
    asyncApiDocumentSchema: createAsyncApiDocumentSchema(schemas.asyncapi),
    asyncApiPayloadValidation: createAsyncApiPayloadValidation(schemas.asyncapi),
  })
