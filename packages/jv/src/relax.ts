// OpenAPI request/response context (reproduces the behaviour of Spectral's oasExample): `required` without the
// properties whose schema is readOnly (request) or writeOnly (response), exactly where oasExample's `relaxRequired`
// removes them from Spectral's prepared copy. The relaxed lists are computed once per node and scope.

import { getProp } from "./base.ts"
import { K_REF, SCOPE_NONE, SCOPE_REQUEST } from "./constants.ts"
import type { NodeSource, ObjKw, SNode } from "./node.ts"
import type { State } from "./state.ts"

const MAX_REF_CHAIN = 64

/** The schema a property resolves to in the resolved tree (`$ref` chains followed). */
const resolved = (node: SNode, source: NodeSource): SNode => {
  let current = node
  for (let i = 0; current.kind === K_REF && i < MAX_REF_CHAIN; i++) current = source.target(current)
  return current
}

const relaxed = (k: ObjKw, required: readonly string[], source: NodeSource, flag: string): readonly string[] => {
  const names = k.propKeys
  return required.filter((name) => {
    const i = names.indexOf(name)
    const schema = i < 0 ? undefined : k.propNodes[i]
    return schema === undefined || getProp(resolved(schema, source).raw, flag) !== true
  })
}

/** The `required` list that applies in the call's scope. */
export const requiredFor = (k: ObjKw, required: readonly string[], st: State): readonly string[] => {
  if (st.scope === SCOPE_NONE || k.propsRaw === null) return required
  if (st.scope === SCOPE_REQUEST) return (k.reqRequest ??= relaxed(k, required, st.source, "readOnly"))
  return (k.reqResponse ??= relaxed(k, required, st.source, "writeOnly"))
}
