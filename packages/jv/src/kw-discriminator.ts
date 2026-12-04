// `discriminator` (Ajv's option, Redocly's fork of the keyword), the last keyword of the object group: the tag value
// selects one branch of `oneOf`/`anyOf`, validated as a plain subschema whose evaluated properties are merged.

import { runOps } from "./eval-run.ts"
import { sub } from "./kernel.ts"
import { itemAt } from "@fast-lint/core"
import type { Discriminator, ObjKw } from "./node.ts"
import { fail, type State } from "./state.ts"

type Data = Readonly<Record<string, unknown>>

/** The branch the tag value selects, or the error when the tag is not a string or names no branch. */
const selected = (discriminator: Discriminator, tag: unknown): number | "tag" | "mapping" => {
  if (typeof tag !== "string") return "tag"
  return discriminator.mapping.get(tag) ?? "mapping"
}

const MESSAGES = {
  tag: (tagName: string) => `tag "${tagName}" must be string`,
  mapping: (tagName: string) => `value of tag "${tagName}" must be in oneOf or anyOf`,
}

export const discriminatorOk = (k: ObjKw, data: Data, st: State): boolean => {
  const discriminator = k.discr
  if (discriminator === null) return true
  const { tagName, keyword } = discriminator
  const tag: unknown = Reflect.get(data, tagName)
  const index = selected(discriminator, tag)
  if (typeof index !== "number") {
    if (st.collect) fail(st, "discriminator", { error: index, tag: tagName, tagValue: tag }, MESSAGES[index](tagName))
    return false
  }
  if (!sub(itemAt(discriminator.branches, index), data, st, itemAt(discriminator.steps, index))) return false
  const ops = st.prog?.[keyword][index]
  if (ops !== undefined) runOps(ops, st)
  return true
}
