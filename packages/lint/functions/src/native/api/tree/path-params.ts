// Tree port of `path-params` (`../path-params.ts`; stage T1): natively Spectral's `oasPathParam` on the `paths` object;
// Redocly's `path-parameters-defined` on every path item once (by its key at its referencing site), a parameter reached
// through `$ref` reported at its definition `from` its referencing site.

import { defineRule } from "@aspec/lint-core"
import { redoclyPathItem, spectralPaths } from "../path-params.ts"
import { isRedocly } from "../support.ts"
import { rootOf, siteKey, type Place } from "./nav.ts"
import type { Port } from "./port.ts"

/** The callbacks a path item is nested in. */
const callbackDepth = (node: Place): number => {
  let depth = 0
  for (let parent = node.parent(); parent !== undefined; parent = parent.parent())
    if (parent.kind === "oas:Callback") depth++
  return depth
}

const pathParams: Port = (request) =>
  isRedocly(request)
    ? defineRule({
        id: "path-params",
        severity: "warn",
        kinds: ["oas:PathItem"],
        visit: (node, ctx) => {
          const item = { key: siteKey(node), value: node.value, path: node.path, depth: callbackDepth(node) }
          redoclyPathItem(item, rootOf(node), ({ from, ...report }) =>
            ctx.report({ ...report, ...(from === undefined ? {} : { from: { at: from } }) }),
          )
        },
      })
    : defineRule({
        id: "path-params",
        severity: "warn",
        once: false,
        kinds: ["oas:Paths"],
        visit: (node, ctx) => spectralPaths(request, node.value, rootOf(node), ctx),
      })

export const PATH_PARAMS_PORTS: Readonly<Record<string, Port>> = { "path-params": pathParams }
