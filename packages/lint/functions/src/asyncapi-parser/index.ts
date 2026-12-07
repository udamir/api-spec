// `@api-spec/lint-functions/asyncapi-parser`: the rule functions of @asyncapi/parser's own AsyncAPI rules (asyncapi/parser-js,
// Apache-2.0, Copyright 2016-2025 AsyncAPI Initiative) that `spectral:asyncapi` has no equivalent for, a separate entry
// so that only a lint with one of these rules loads them.

import {
  asyncApiParserCheckId,
  asyncApiParserOperationMessagesUnambiguity,
  asyncApiParserUnusedSecuritySchemes,
} from "./checks.ts"
import { asyncApiParserMessageExamples } from "./message-examples.ts"

export { AVRO_FORMATS, avroToJsonSchema } from "./avro.ts"
export {
  asyncApiParserCheckId,
  asyncApiParserMessageExamples,
  asyncApiParserOperationMessagesUnambiguity,
  asyncApiParserUnusedSecuritySchemes,
}

/** The functions by the name the parser-js rule definitions use (`@api-spec/lint-rulesets`). */
export const asyncApiParserFunctions = Object.freeze({
  asyncApiParserCheckId,
  asyncApiParserMessageExamples,
  asyncApiParserOperationMessagesUnambiguity,
  asyncApiParserUnusedSecuritySchemes,
})
