// `discriminator` at validation time (an opt-in keyword), the last keyword of the object group: the tag value, read
// as any other property is read, selects one branch of `oneOf`/`anyOf`, which is validated as a plain subschema;
// when it passes, its evaluated properties are merged as `oneOf`/`anyOf` would merge them.

import { itemAt } from "../core/base.ts"
import { runOps } from "../evaluation/run.ts"
import { sub } from "../runtime/kernel.ts"
import type { ObjKw } from "../compile/node.ts"
import { fail, type State } from "../runtime/state.ts"

type Data = Readonly<Record<string, unknown>>

/** The selected branch of the discriminator of `k`, or a `discriminator` error; true without a discriminator. */
export const discriminatorOk = (k: ObjKw, data: Data, st: State): boolean => {
  const d = k.discr
  if (d === null) return true
  const tagName = d.tagName
  const tag: unknown = st.read(data, tagName)
  if (typeof tag !== "string") {
    if (st.collect)
      fail(st, "discriminator", { error: "tag", tag: tagName, tagValue: tag }, `tag "${tagName}" must be string`)
    return false
  }
  const index = d.mapping.get(tag)
  if (index === undefined) {
    if (st.collect)
      fail(
        st,
        "discriminator",
        { error: "mapping", tag: tagName, tagValue: tag },
        `value of tag "${tagName}" must be in oneOf or anyOf`,
      )
    return false
  }
  if (!sub(itemAt(d.branches, index), data, st, itemAt(d.steps, index))) return false
  const merges = st.prog?.[d.keyword][index]
  if (merges !== undefined) runOps(merges, st)
  return true
}
