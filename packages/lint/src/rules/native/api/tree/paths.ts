// Path keys (C4b): `no-identical-paths`, `no-ambiguous-paths`, `path-declarations-must-exist`,
// `path-keys-no-trailing-slash`, `path-not-include-query`, `no-http-verbs-in-paths`, `paths-kebab-case`,
// `path-segment-plural`, `path-http-verbs-order`; their checks are `../paths.ts`' and `../ambiguous-paths.ts`'.
// Natively the key rules are path rules at `/paths` that check its keys in one visit (one visit per key, `"/paths": {
// "/*": … }`, measured 2 to 4 times the rule time per corpus round); under the Redocly profile they visit every path
// item Redocly's walk visits (callbacks and webhooks included, each object once; `path-not-include-query` the path
// items of `paths`) and report at the key of the referencing site (`rawLocation`), or at the path item, in the file
// bundling inlined it from (`location`, through `node.ref()` at an inlined node).

import {
  defineRule,
  type FileLocation,
  type NodeView,
  type RuleContext,
  type RuleDefinition,
} from "../../../../core/index.ts"
import { ambiguousPaths } from "../ambiguous-paths.ts"
import {
  declarations,
  DEFAULT_ORDER,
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
import type { NativeRuleImplementation, NativeRuleRequest } from "../types.ts"
import { nearest, rawPlace, referencedFrom, siteKey } from "./nav.ts"
import { implementation, type Port } from "./port.ts"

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

/** A key rule's implementation. */
const keyRule = (id: string, docs: string, rule: KeyRule, defaults: Readonly<Record<string, unknown>> = {}) =>
  implementation(id, docs, keyPort(id, rule), { defaults })

export const PATH_RULES: Readonly<Record<string, NativeRuleImplementation>> = {
  "no-identical-paths": implementation(
    "no-identical-paths",
    "no-identical-paths",
    pathsPort("no-identical-paths", identicalPaths),
  ),
  "path-declarations-must-exist": keyRule("path-declarations-must-exist", "path-declaration-must-exist", declarations),
  "path-keys-no-trailing-slash": keyRule("path-keys-no-trailing-slash", "no-path-trailing-slash", trailingSlash),
  "path-not-include-query": keyRule("path-not-include-query", "path-not-include-query", query),
  "no-http-verbs-in-paths": keyRule("no-http-verbs-in-paths", "no-http-verbs-in-paths", verbs, {
    splitIntoWords: false,
    excludedPaths: [],
  }),
  "paths-kebab-case": keyRule("paths-kebab-case", "paths-kebab-case", kebab),
  "path-segment-plural": keyRule("path-segment-plural", "path-segment-plural", plural, {
    ignoreLastPathSegment: false,
    exceptions: [],
  }),
  "path-http-verbs-order": implementation("path-http-verbs-order", "path-http-verbs-order", verbsOrderPort, {
    defaults: { order: DEFAULT_ORDER },
  }),
  "no-ambiguous-paths": implementation(
    "no-ambiguous-paths",
    "no-ambiguous-paths",
    pathsPort("no-ambiguous-paths", ambiguousPaths),
  ),
}
