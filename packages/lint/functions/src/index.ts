// Public API of @api-spec/lint-functions: Spectral's core functions and the OpenAPI and AsyncAPI ruleset functions,
// with registries by Spectral function name, and the buf lint functions over ProtoAPI documents.

import type { RuleFunction } from "@api-spec/lint-core"
import {
  asyncApi2ChannelServers,
  asyncApi2MessageIdUniqueness,
  asyncApi2OperationIdUniqueness,
  asyncApiChannelParameters,
} from "./asyncapi/checks.ts"
import { createAsyncApiDocumentSchema } from "./asyncapi/document-schema.ts"
import {
  asyncApi2MessageExamplesValidation,
  asyncApiSchemaValidation,
  createAsyncApiPayloadValidation,
} from "./asyncapi/schema-functions.ts"
import { asyncApiSecurity } from "./asyncapi/security.ts"
import type { AsyncApiSpecs } from "./asyncapi/specs.ts"
import { alphabetical } from "./core/alphabetical.ts"
import { defined, falsy, truthy, undefined as undefinedFunction } from "./core/basic.ts"
import { casing } from "./core/casing.ts"
import { enumeration } from "./core/enumeration.ts"
import { length } from "./core/length.ts"
import { or, xor } from "./core/or-xor.ts"
import { pattern } from "./core/pattern.ts"
import { schema } from "./core/schema.ts"
import { unreferencedReusableObject } from "./core/unreferenced.ts"
import { createOasDocumentSchema, type OasDocumentSchemas } from "./oas/document-schema.ts"
import { oasDiscriminator, refSiblings, typedEnum } from "./oas/schema-checks.ts"
import { oasSecurityDefined, oasTagDefined, oasUnusedComponent } from "./oas/document-checks.ts"
import { oasExample } from "./oas/example.ts"
import { oasSchema } from "./oas/oas-schema.ts"
import { oasOpFormDataConsumeCheck, oasOpIdUnique, oasOpParams, oasOpSuccessResponse } from "./oas/operation-checks.ts"
import { oasPathParam } from "./oas/path-param.ts"
import { serverVariables } from "./shared/server-variables.ts"
import { uniquenessTags } from "./shared/uniqueness-tags.ts"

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
export type { SchemaOptions } from "./core/schema.ts"
export { prepareAsyncApiResults } from "./asyncapi/document-schema.ts"
export { mergeTraits } from "./asyncapi/merge-traits.ts"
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
} from "./define/define.ts"
export { FunctionOptionsError } from "./define/options-error.ts"
export { printValue } from "./print.ts"
export * from "./proto/index.ts"
export type { LiteError, LiteNode, LiteSchema } from "./schema-lite/types.ts"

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
