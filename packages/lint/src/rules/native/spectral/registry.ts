// The native ports of the Spectral and parser-js rules `aspec:recommended` and `aspec:all` ran on Spectral's
// resolved tree (performance step S3), by canonical catalog id: they read the bundle and follow references where the
// resolved tree has them replaced, so the native presets no longer build the resolved tree for these rules. The
// Spectral presets (`spectral:*`, `--compat spectral`) keep Spectral's implementations.

import type { NativeRuleImplementation } from "../types.ts"
import { documentSchemaPort, payloadSchemaPort } from "./schemas.ts"
import {
  stepDescription,
  stepOperationPath,
  stepStepId,
  workflowDescription,
  workflowSummary,
  workflowWorkflowId,
} from "./arazzo.ts"
import {
  channelNoEmptyParameter,
  channelNoQueryNorFragment,
  channelParameters,
  channelServersRule,
  headersSchemaTypeObject,
  messageMessageId,
  messageMessageIdUniqueness,
  payloadUnsupportedSchemaFormat,
  serverNoEmptyVariable,
} from "./asyncapi.ts"
import {
  apiIdUri,
  apiTags,
  defaultContentType,
  infoContactProperties,
  infoDescription,
  infoSummary,
  latestVersion,
} from "./document.ts"
import {
  oas2AnyOf,
  oas2ApiHost,
  oas2ApiSchemes,
  oas2Discriminator,
  oas2OneOf,
  oas2OperationFormDataConsumeCheck,
  oas3CallbacksInCallbacks,
  oas3_1CallbacksInWebhook,
  oas3_1ServersInWebhook,
  oas3_2NoDeprecatedXmlAttribute,
} from "./openapi.ts"

export const spectralRules: Readonly<Record<string, NativeRuleImplementation>> = {
  "info-description": infoDescription,
  "info-summary": infoSummary,
  "info-contact-properties": infoContactProperties,
  "api-tags": apiTags,
  "latest-version": latestVersion,
  "default-content-type": defaultContentType,
  "api-id-uri": apiIdUri,
  "oas2-api-host": oas2ApiHost,
  "oas2-api-schemes": oas2ApiSchemes,
  "oas2-discriminator": oas2Discriminator,
  "oas2-anyOf": oas2AnyOf,
  "oas2-oneOf": oas2OneOf,
  "oas2-operation-formData-consume-check": oas2OperationFormDataConsumeCheck,
  "oas3-callbacks-in-callbacks": oas3CallbacksInCallbacks,
  "oas3_1-callbacks-in-webhook": oas3_1CallbacksInWebhook,
  "oas3_1-servers-in-webhook": oas3_1ServersInWebhook,
  "oas3_2-no-deprecated-xml-attribute": oas3_2NoDeprecatedXmlAttribute,
  "server-no-empty-variable": serverNoEmptyVariable,
  "channel-no-empty-parameter": channelNoEmptyParameter,
  "channel-no-query-nor-fragment": channelNoQueryNorFragment,
  "channel-parameters": channelParameters,
  "channel-servers": channelServersRule,
  "headers-schema-type-object": headersSchemaTypeObject,
  "message-messageId-uniqueness": messageMessageIdUniqueness,
  "message-messageId": messageMessageId,
  "payload-unsupported-schemaFormat": payloadUnsupportedSchemaFormat,
  "workflow-workflowId": workflowWorkflowId,
  "workflow-description": workflowDescription,
  "workflow-summary": workflowSummary,
  "step-description": stepDescription,
  "step-stepId": stepStepId,
  "step-operationPath": stepOperationPath,
  // stage T3: Spectral's checks with the official JSON Schemas, in the place of the Spectral rules
  "document-schema": documentSchemaPort,
  "payload-schema": payloadSchemaPort,
}
