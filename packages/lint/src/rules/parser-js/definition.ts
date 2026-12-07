// oxlint-disable unicorn/no-thenable -- rule definitions name their clauses `then`, as Spectral's do
// The rules of @asyncapi/parser (asyncapi/parser-js commit 0541953, `packages/parser/src/ruleset`, Apache-2.0,
// Copyright 2016-2025 AsyncAPI Initiative) that `spectral:asyncapi` has no equivalent for, by parser-js's rule id:
// the catalog's implementations of their parser-js aliases (D-52, D-53). Each keeps the formats of the parser-js
// ruleset it belongs to (`recommendedRuleset` and the v2 rulesets: AsyncAPI 2.x, `v3CoreRuleset`: 3.x).

import { aas2_0, aas2_1, aas2_2, aas2_3, aas2_4, aas2_5, aas2_6, aas3_0, aas3_1 } from "../../model/index.ts"
import type { RulesetDefinition } from "../builtin/types.ts"

const V2 = [aas2_6, aas2_5, aas2_4, aas2_3, aas2_2, aas2_1, aas2_0]
const V3 = [aas3_1, aas3_0]

/** `message` and `oneOf` messages of the operations of channels and component channels, and component messages. */
const MESSAGES = [
  '$.channels.*.[publish,subscribe][?(@property === "message" && !@null && @.oneOf == void 0)]',
  "$.channels.*.[publish,subscribe].message.oneOf.*",
  '$.components.channels.*.[publish,subscribe][?(@property === "message" && !@null && @.oneOf == void 0)]',
  "$.components.channels.*.[publish,subscribe].message.oneOf.*",
  "$.components.messages.*",
]

const CUSTOM = "!@null && @.schemaFormat !== void 0"
const OPERATION_MESSAGE = `[?(@property === 'message' && ${CUSTOM})]`

/** Messages and message traits with an explicit `schemaFormat`. */
const CUSTOM_FORMAT_MESSAGES = [
  `$.channels.*.[publish,subscribe]${OPERATION_MESSAGE}`,
  `$.channels.*.[publish,subscribe].message.oneOf[?(${CUSTOM})]`,
  `$.components.channels.*.[publish,subscribe]${OPERATION_MESSAGE}`,
  `$.components.channels.*.[publish,subscribe].message.oneOf[?(${CUSTOM})]`,
  `$.components.messages[?(${CUSTOM})]`,
  `$.channels.*.[publish,subscribe].message.traits[?(${CUSTOM})]`,
  `$.channels.*.[publish,subscribe].message.oneOf.*.traits[?(${CUSTOM})]`,
  `$.components.channels.*.[publish,subscribe].message.traits[?(${CUSTOM})]`,
  `$.components.channels.*.[publish,subscribe].message.oneOf.*.traits[?(${CUSTOM})]`,
  `$.components.messages.*.traits[?(${CUSTOM})]`,
  `$.components.messageTraits[?(${CUSTOM})]`,
]

export const ASYNCAPI_PARSER_DEFINITION: RulesetDefinition = {
  formats: [...V2, ...V3],
  rules: {
    "asyncapi-id": {
      description: 'AsyncAPI document should have "id" field.',
      formats: V2,
      given: "$",
      then: { field: "id", function: "truthy" },
    },
    "asyncapi-defaultContentType": {
      description: 'AsyncAPI document should have "defaultContentType" field.',
      formats: V2,
      given: "$",
      then: { field: "defaultContentType", function: "truthy" },
    },
    "asyncapi2-message-messageId": {
      description: 'Message should have a "messageId" field defined.',
      // message.messageId is available starting from 2.4
      formats: [aas2_6, aas2_5, aas2_4],
      given: MESSAGES,
      then: { function: "asyncApiParserCheckId", functionOptions: { idField: "messageId" } },
    },
    "asyncapi2-unused-securityScheme": {
      description: "Potentially unused security scheme has been detected in AsyncAPI document.",
      severity: "info",
      formats: V2,
      resolved: false,
      given: "$",
      then: { function: "asyncApiParserUnusedSecuritySchemes" },
    },
    "asyncapi2-message-examples-custom-format": {
      description: "Examples of message object should validate against a payload with an explicit schemaFormat.",
      message: "{{error}}",
      severity: "error",
      formats: V2,
      given: CUSTOM_FORMAT_MESSAGES,
      then: { function: "asyncApiParserMessageExamples" },
    },
    "asyncapi3-operation-messages-from-referred-channel": {
      description:
        'Operation "messages" must be a subset of the messages defined in the channel referenced in this operation.',
      message: "{{error}}",
      severity: "error",
      formats: V3,
      resolved: false,
      given: ["$.operations.*", "$.components.operations.*"],
      then: { function: "asyncApiParserOperationMessagesUnambiguity" },
    },
    "asyncapi3-required-operation-channel-unambiguity": {
      description:
        'The "channel" field of an operation under the root "operations" object must always reference a channel under the root "channels" object.',
      severity: "error",
      formats: V3,
      resolved: false,
      given: "$.operations.*",
      then: { field: "channel.$ref", function: "pattern", functionOptions: { match: "#\\/channels\\/" } },
    },
    "asyncapi3-required-channel-servers-unambiguity": {
      description:
        'The "servers" field of a channel under the root "channels" object must always reference a subset of the servers under the root "servers" object.',
      severity: "error",
      formats: V3,
      resolved: false,
      given: "$.channels.*",
      then: { field: "$.servers.*.$ref", function: "pattern", functionOptions: { match: "#\\/servers\\/" } },
    },
  },
}
