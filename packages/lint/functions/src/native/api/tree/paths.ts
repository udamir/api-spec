// Tree ports of the path rules (`../paths.ts`, `../ambiguous-paths.ts`; stage T1). Natively the key rules are path
// rules at `/paths` that check its keys in one visit (one visit per key, `"/paths": { "/*": … }`, measured 2 to 4 times
// the rule time per corpus round); under the Redocly profile they visit every path item Redocly's walk visits (callbacks
// and webhooks included, each object once; `path-not-include-query` the path items of `paths`) and report at the key of
// the referencing site (`rawLocation`), or at the path item, in the file bundling inlined it from (`location`, through
// `node.ref()` at an inlined node).

import { defineRule, type FileLocation, type NodeView, type RuleContext, type RuleDefinition } from "@aspec/lint-core"
import { ambiguousPaths } from "../ambiguous-paths.ts"
import {
  declarations,
  identicalPaths,
  kebab,
  misordered,
  plural,
  query,
  trailingSlash,
  verbs,
  verbsOrder,
  type KeyRule,
} from "../paths.ts"
import { isRedocly, keysOf, placePath, refPlace } from "../support.ts"
import type { NativeRuleRequest } from "../types.ts"
import { nearest, rawPlace, referencedFrom, siteKey } from "./nav.ts"
import type { Port } from "./port.ts"

/** Natively: the keys of `paths`, reported on each key. */
const nativeKeys = (id: string, rule: KeyRule, request: NativeRuleRequest): RuleDefinition => {
  const check = rule.check(request)
  return defineRule({
    id,
    severity: "warn",
    paths: {
      openapi: {
        "/paths": {
          visit: (node, ctx) => {
            for (const key of keysOf(node.value))
              check(key, (message) => ctx.report({ message, path: [key], onKey: true }))
          },
        },
      },
    },
  })
}

/** Redocly's `location` of a path item bundling inlined from another file: the file and pointer its `$ref` names. */
const inlinedPlace = (node: NodeView): FileLocation | undefined => {
  if (referencedFrom(node) !== undefined) return undefined
  // at a kind visit, `ref()` names only a `$ref` bundling inlined (sites are visited as `ref`)
  const ref = node.ref()
  if (ref === undefined) return undefined
  const place = refPlace(ref.source ?? "", ref.written)
  return { source: place.source, path: placePath(place) }
}

/**
 * Redocly: every path item once (`scope: "all"`) or each visit of a path item of `paths` (`"paths"`), reported at the
 * key of its referencing site (`rawLocation`) or at the path item where it is written (`location`).
 */
const redoclyKeys = (id: string, rule: KeyRule, request: NativeRuleRequest): RuleDefinition => {
  const check = rule.check(request)
  return defineRule({
    id,
    severity: "warn",
    kinds: ["oas:PathItem"],
    once: rule.scope === "all",
    visit: (node, ctx) => {
      if (rule.scope === "paths" && nearest(node, "oas:Paths", ["oas:PathItem"]) === undefined) return
      const at = rule.place === "rawLocation" ? rawPlace(node).path : node.path
      const location = rule.place === "location" ? inlinedPlace(node) : undefined
      check(String(siteKey(node)), (message) =>
        ctx.report({ message, onKey: true, ...(location === undefined ? { at } : { location }) }),
      )
    },
  })
}

/** A key rule's port: the native one, and Redocly's. */
const keyPort =
  (id: string, rule: KeyRule): Port =>
  (request) =>
    isRedocly(request) ? redoclyKeys(id, rule, request) : nativeKeys(id, rule, request)

/** A check of the keys of a `paths` object, at the `paths` kind node. */
const pathsPort =
  (id: string, check: typeof identicalPaths): Port =>
  (request) =>
    defineRule({
      id,
      severity: "warn",
      kinds: ["oas:Paths"],
      once: false,
      visit: (node: NodeView, ctx: RuleContext) =>
        check(request, node.value, (key, message) => ctx.report({ message, path: [key], onKey: true })),
    })

const verbsOrderPort: Port = (request) => {
  const order = verbsOrder(request)
  return defineRule({
    id: "path-http-verbs-order",
    severity: "warn",
    kinds: ["oas:PathItem"],
    visit: (node, ctx) =>
      misordered(request, order, node.value, (method, message) => ctx.report({ message, path: [method], onKey: true })),
  })
}

export const PATH_PORTS: Readonly<Record<string, Port>> = {
  "no-identical-paths": pathsPort("no-identical-paths", identicalPaths),
  "no-ambiguous-paths": pathsPort("no-ambiguous-paths", ambiguousPaths),
  "path-declarations-must-exist": keyPort("path-declarations-must-exist", declarations),
  "path-keys-no-trailing-slash": keyPort("path-keys-no-trailing-slash", trailingSlash),
  "path-not-include-query": keyPort("path-not-include-query", query),
  "no-http-verbs-in-paths": keyPort("no-http-verbs-in-paths", verbs),
  "paths-kebab-case": keyPort("paths-kebab-case", kebab),
  "path-segment-plural": keyPort("path-segment-plural", plural),
  "path-http-verbs-order": verbsOrderPort,
}
