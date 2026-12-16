// The info rules: a member of the Info object (OpenAPI and AsyncAPI) that documents the API is present and not empty.

import { isPlainObject } from "../../../core/index.ts"
import { empty, missing } from "../../catalog/messages.ts"
import type { NativeRuleBody } from "../../catalog/types.ts"
import { onObjects } from "../support/visit.ts"

/** True for a value that documents nothing: an empty or blank string, an empty object. */
const isEmpty = (value: unknown): boolean =>
  (typeof value === "string" && value.trim() === "") || (isPlainObject(value) && Object.keys(value).length === 0)

/** The rule body that reports an Info object without the member, or with an empty one. */
export const infoMemberRule = (member: string): NativeRuleBody => {
  const visit = onObjects((info, _node, ctx) => {
    const value = info[member]
    if (value === undefined || value === null) ctx.report({ message: missing("Info", member) })
    else if (isEmpty(value)) ctx.report({ message: empty("Info", member), path: [member] })
  })
  return { kinds: { "oas:Info": visit, "asyncapi:Info": visit } }
}

/** An OpenAPI document whose Info object has the line `member` (`contact: { name: n }`), for the rules' examples. */
export const infoDocument = (member: string): string =>
  `openapi: 3.1.0\ninfo:\n  title: Pets\n  version: '1'\n  ${member}\npaths: {}\n`
