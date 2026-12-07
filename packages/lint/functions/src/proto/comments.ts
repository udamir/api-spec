// buf lint COMMENTS rules (bufbuild/buf v1.75.0, Apache-2.0): enums, enum values, fields, messages, oneofs, rpcs and
// services have a leading comment with a non-empty line that does not start with an excluded prefix. ProtoAPI's
// `description` is the leading and the trailing comment without tag lines, AIP prefixes and directive lines.

import { getString } from "@api-spec/lint-core"
import type { RuleFunction } from "@api-spec/lint-core"
import type { ProtoElement, ProtoIndex } from "./model.ts"
import { bufFunction, owned, quote, report } from "./rule.ts"

/** buf's `validLeadingComment`: a non-empty line that starts with none of the excludes (none: never valid). */
export const validComment = (excludes: readonly string[], comment: string): boolean =>
  comment.split("\n").some((raw) => {
    const line = raw.trim()
    return line !== "" && excludes.some((exclude) => !line.startsWith(exclude))
  })

type Select = (index: ProtoIndex) => readonly ProtoElement[]

/** The message of an element without a documentation comment; undefined when it has one. */
export const commentMessage = (
  excludes: readonly string[],
  value: unknown,
  label: string,
  name: string,
): string | undefined =>
  validComment(excludes, getString(value, "description") ?? "")
    ? undefined
    : `${label} ${quote(name)} should have a non-empty comment for documentation.`

const commentRule = (name: string, select: Select, label: string): RuleFunction =>
  bufFunction(name, (scope) => {
    for (const element of owned(scope, select(scope.index))) {
      const message = commentMessage(scope.options.commentExcludes, element.value, label, element.name)
      if (message !== undefined) report(scope, element.path, message)
    }
  })

/** COMMENT_ENUM */
export const bufCommentEnum = commentRule("bufCommentEnum", (index) => index.enums, "Enum")
/** COMMENT_ENUM_VALUE */
export const bufCommentEnumValue = commentRule("bufCommentEnumValue", (index) => index.values, "Enum value")
/** COMMENT_FIELD (group and delimited fields are skipped: their comment belongs to the message) */
export const bufCommentField = commentRule(
  "bufCommentField",
  (index) => index.fields.filter((field) => field.value["delimited"] !== true),
  "Field",
)
/** COMMENT_MESSAGE */
export const bufCommentMessage = commentRule("bufCommentMessage", (index) => index.messages, "Message")
/** COMMENT_ONEOF */
export const bufCommentOneof = commentRule("bufCommentOneof", (index) => index.oneofs, "Oneof")
/** COMMENT_RPC */
export const bufCommentRpc = commentRule("bufCommentRpc", (index) => index.methods, "RPC")
/** COMMENT_SERVICE */
export const bufCommentService = commentRule("bufCommentService", (index) => index.services, "Service")
