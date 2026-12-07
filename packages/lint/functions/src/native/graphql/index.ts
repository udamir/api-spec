// `@api-spec/lint-functions/graphql`: graphql-eslint's schema rules ported to the tree engine (design chapter 16 §16.6.7,
// stage TG), by canonical id: 22 of the plugin's own rules and the 11 graphql-js validations it wraps. A separate entry
// from the other native rules, loaded only when a configuration selects a GraphQL rule for a GraphAPI document.

import type { NativeRuleImplementation } from "../types.ts"
import { alphabetize } from "./alphabetize.ts"
import { descriptionStyle, noHashtagDescription, requireDescription } from "./descriptions.ts"
import { requireDeprecationDate, requireDeprecationReason } from "./deprecation.ts"
import {
  noTypenamePrefix,
  requireNullableFieldsWithOneof,
  requireTypePatternWithOneof,
  strictIdInTypes,
  uniqueEnumValueNames,
} from "./members.ts"
import { namingConvention } from "./naming.ts"
import { noUnreachableTypes } from "./reachable.ts"
import { relayArguments, relayConnectionTypes, relayPageInfo } from "./relay.ts"
import { relayEdgeTypes } from "./relay-edges.ts"
import {
  inputName,
  noRootType,
  noScalarResultTypeOnMutation,
  requireFieldOfTypeQueryInMutationResult,
  requireNullableResultInRoot,
} from "./roots.ts"
import {
  knownArgumentNames,
  knownDirectives,
  knownTypeNames,
  loneSchemaDefinition,
  possibleTypeExtension,
  providedRequiredArguments,
  uniqueDirectiveNames,
  uniqueDirectiveNamesPerLocation,
  uniqueFieldDefinitionNames,
  uniqueOperationTypes,
  uniqueTypeNames,
} from "./validation.ts"

/** The GraphQL rules by canonical id (graphql-eslint's rule names). */
export const graphqlRules: Readonly<Record<string, NativeRuleImplementation>> = {
  alphabetize,
  "description-style": descriptionStyle,
  "input-name": inputName,
  "known-argument-names": knownArgumentNames,
  "known-directives": knownDirectives,
  "known-type-names": knownTypeNames,
  "lone-schema-definition": loneSchemaDefinition,
  "naming-convention": namingConvention,
  "no-hashtag-description": noHashtagDescription,
  "no-root-type": noRootType,
  "no-scalar-result-type-on-mutation": noScalarResultTypeOnMutation,
  "no-typename-prefix": noTypenamePrefix,
  "no-unreachable-types": noUnreachableTypes,
  "possible-type-extension": possibleTypeExtension,
  "provided-required-arguments": providedRequiredArguments,
  "relay-arguments": relayArguments,
  "relay-connection-types": relayConnectionTypes,
  "relay-edge-types": relayEdgeTypes,
  "relay-page-info": relayPageInfo,
  "require-deprecation-date": requireDeprecationDate,
  "require-deprecation-reason": requireDeprecationReason,
  "require-description": requireDescription,
  "require-field-of-type-query-in-mutation-result": requireFieldOfTypeQueryInMutationResult,
  "require-nullable-fields-with-oneof": requireNullableFieldsWithOneof,
  "require-nullable-result-in-root": requireNullableResultInRoot,
  "require-type-pattern-with-oneof": requireTypePatternWithOneof,
  "strict-id-in-types": strictIdInTypes,
  "unique-directive-names": uniqueDirectiveNames,
  "unique-directive-names-per-location": uniqueDirectiveNamesPerLocation,
  "unique-enum-value-names": uniqueEnumValueNames,
  "unique-field-definition-names": uniqueFieldDefinitionNames,
  "unique-operation-types": uniqueOperationTypes,
  "unique-type-names": uniqueTypeNames,
}
