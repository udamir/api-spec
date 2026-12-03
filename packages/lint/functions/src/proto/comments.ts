// buf lint COMMENTS rules (bufbuild/buf v1.75.0, Apache-2.0): enums, enum values, fields, messages, oneofs, rpcs and
// services have a leading comment with a non-empty line that does not start with an excluded prefix. ProtoAPI's
// `description` is the leading and the trailing comment without tag lines, AIP prefixes and directive lines.

import { getString } from "@fast-lint/core"
import type { RuleFunction } from "@fast-lint/core"
import type { ProtoElement, ProtoIndex } from "./model.ts"
import { bufFunction, owned, quote, report } from "./rule.ts"

/** buf's `validLeadingComment`: a non-empty line that starts with none of the excludes (none: never valid). */
export const validComment = (excludes: readonly string[], comment: string): boolean =>
  comment.split("\n").some((raw) => {
    const line = raw.trim()
    return line !== "" && excludes.some((exclude) => !line.startsWith(exclude))
  })

type Select = (index: ProtoIndex) => readonly ProtoElement[]

const commentRule = (select: Select, label: string): RuleFunction =>
  bufFunction((scope) => {
    for (const element of owned(scope, select(scope.index))) {
      if (!validComment(scope.options.commentExcludes, getString(element.value, "description") ?? ""))
        report(
          scope,
          element.path,
          `${label} ${quote(element.name)} should have a non-empty comment for documentation.`,
        )
    }
  })

/** COMMENT_ENUM */
export const bufCommentEnum = commentRule((index) => index.enums, "Enum")
/** COMMENT_ENUM_VALUE */
export const bufCommentEnumValue = commentRule((index) => index.values, "Enum value")
/** COMMENT_FIELD (group and delimited fields are skipped: their comment belongs to the message) */
export const bufCommentField = commentRule(
  (index) => index.fields.filter((field) => field.value["delimited"] !== true),
  "Field",
)
/** COMMENT_MESSAGE */
export const bufCommentMessage = commentRule((index) => index.messages, "Message")
/** COMMENT_ONEOF */
export const bufCommentOneof = commentRule((index) => index.oneofs, "Oneof")
/** COMMENT_RPC */
export const bufCommentRpc = commentRule((index) => index.methods, "RPC")
/** COMMENT_SERVICE */
export const bufCommentService = commentRule((index) => index.services, "Service")
