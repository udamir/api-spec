// Path keys (C4b): `no-identical-paths`, `path-declarations-must-exist`, `path-keys-no-trailing-slash`,
// `path-not-include-query` (common predicates), `no-http-verbs-in-paths`, `paths-kebab-case`, `path-segment-plural`,
// `path-http-verbs-order` (Redocly's). Natively the key rules check the keys of `paths`; under the Redocly profile
// every path item Redocly's walk visits (callbacks and webhooks included, each object once). Redocly 2.87.0
// `rules/common/{no-identical-paths,path-declaration-must-exist,no-path-trailing-slash,path-not-include-query,
// no-http-verbs-in-paths,paths-kebab-case,path-segment-plural,path-http-verbs-order}.ts` (MIT, see NOTICE).

import { AspecLintError, type ModelNode, type NativeRuleContext } from "@aspec/lint-core"
import { notCase, quote } from "../messages.ts"
import { isSingular } from "./pluralize.ts"
import {
  implementation,
  inlinedPlace,
  isRedocly,
  keysOf,
  option,
  rawNode,
  siteKey,
  stringsOption,
  worded,
} from "./support.ts"
import type { NativeRuleRequest, RuleBody } from "./types.ts"
import { seenSet } from "./walk.ts"
import { nearest } from "./tree/nav.ts"

/** A check of one path key; `at` is the node the key belongs to (the report is on its key). */
export type KeyCheck = (key: string, report: (message: string) => void) => void

/** Where Redocly reports a key problem: the resolved path item (`location`) or the referencing site (`rawLocation`). */
export type KeyPlace = "location" | "rawLocation"

/** Redocly visits only the path items of `paths` (`Paths > PathItem`), or every path item. */
export type KeyScope = "paths" | "all"

export interface KeyRule {
  readonly check: (request: NativeRuleRequest) => KeyCheck
  readonly place: KeyPlace
  readonly scope: KeyScope
}

const redoclyKeyBody = (rule: KeyRule, request: NativeRuleRequest): RuleBody<ReturnType<typeof seenSet>> => {
  const check = rule.check(request)
  return {
    on: ["oas:PathItem"],
    create: seenSet,
    check: (node, context, seen) => {
      if (rule.scope === "paths" ? nearest(node, "oas:Paths", ["oas:PathItem"]) === undefined : !seen.first(node.value))
        return
      const at = rule.place === "rawLocation" ? rawNode(node) : node
      const location = rule.place === "location" ? inlinedPlace(node, context) : undefined
      check(String(siteKey(node)), (message) =>
        context.report({ message, onKey: true, ...(location === undefined ? { at } : { location }) }),
      )
    },
  }
}

/** Natively: the keys of `paths`. */
const nativeKeyBody = (rule: KeyRule, request: NativeRuleRequest): RuleBody => {
  const check = rule.check(request)
  return {
    on: ["oas:Paths"],
    check: (node, context) => {
      for (const key of keysOf(node.value))
        check(key, (message) => context.report({ message, path: [key], onKey: true }))
    },
  }
}

const keyRule = (id: string, docs: string, rule: KeyRule, defaults: Readonly<Record<string, unknown>> = {}) =>
  implementation(
    id,
    docs,
    (request) => (isRedocly(request) ? redoclyKeyBody(rule, request) : nativeKeyBody(rule, request)),
    defaults,
  )

export const declarations: KeyRule = {
  place: "location",
  scope: "all",
  check: (request) => (key, report) => {
    if (key.includes("{}"))
      report(
        worded(
          request,
          "Path parameter declarations must be non-empty. `{}` is invalid.",
          `Path ${quote(key)} has an empty parameter "{}"`,
        ),
      )
  },
}

export const trailingSlash: KeyRule = {
  place: "rawLocation",
  scope: "all",
  check: (request) => (key, report) => {
    if (key.endsWith("/") && key !== "/")
      report(worded(request, `\`${key}\` should not have a trailing slash.`, `Path ${quote(key)} ends with a slash`))
  },
}

export const query: KeyRule = {
  place: "location",
  scope: "paths",
  check: (request) => (key, report) => {
    if (key.includes("?"))
      report(
        worded(
          request,
          "Don't put query string items in the path, they belong in parameters with `in: query`.",
          `Path ${quote(key)} contains a query string; use parameters in "query"`,
        ),
      )
  },
}

export const kebab: KeyRule = {
  place: "location",
  scope: "all",
  check: (request) => (key, report) => {
    const segments = key
      .slice(1)
      .split("/")
      .filter((segment) => segment !== "")
    if (!segments.every((segment) => /^{.+}$/.test(segment) || /^[a-z0-9-.]+$/.test(segment)))
      report(worded(request, `\`${key}\` does not use kebab-case.`, notCase("Path", key, "kebab-case")))
  },
}

const isPathParameter = (segment: string): boolean => segment.startsWith("{") && segment.endsWith("}")

/** Redocly's `splitCamelCaseIntoWords`. */
const words = (text: string): Set<string> => {
  const camel = text
    .split(/(?:[-._])|([A-Z][a-z]+)/)
    .filter((item) => Boolean(item))
    .map((item) => item.toLocaleLowerCase())
  const caps = text
    .split(/([A-Z]{2,})/)
    .filter((item) => item !== "" && item === item.toUpperCase())
    .map((item) => item.toLocaleLowerCase())
  return new Set([...camel, ...caps])
}

const HTTP_METHODS = ["get", "head", "post", "put", "patch", "delete", "options", "trace"]

export const verbs: KeyRule = {
  place: "location",
  scope: "all",
  check: (request) => {
    const split = option(request, "splitIntoWords") === true
    const excluded = stringsOption(request, "excludedPaths") ?? []
    return (key, report) => {
      if (!key.startsWith("/") || excluded.includes(key)) return
      for (const segment of key.split("/")) {
        if (segment === "" || isPathParameter(segment)) continue
        const has = split ? words(segment) : undefined
        for (const method of HTTP_METHODS)
          if (has === undefined ? segment.toLocaleLowerCase().includes(method) : has.has(method))
            report(
              worded(
                request,
                `path \`${key}\` should not contain http verb ${method}`,
                `Path ${quote(key)} contains the HTTP method ${quote(method)}`,
              ),
            )
      }
    }
  },
}

export const plural: KeyRule = {
  place: "location",
  scope: "all",
  check: (request) => {
    const ignoreLast = Boolean(option(request, "ignoreLastPathSegment"))
    const exceptions = stringsOption(request, "exceptions") ?? []
    // Redocly checks the empty segment of a trailing slash too (and calls it singular); natively it is no word
    return (key, report) => {
      if (!key.startsWith("/")) return
      const segments = key.split("/").slice(1)
      if (ignoreLast && segments.length > 0) segments.pop()
      for (const segment of segments.filter((item) => isRedocly(request) || item !== ""))
        if (!exceptions.includes(segment) && !isPathParameter(segment) && isSingular(segment))
          report(
            worded(
              request,
              `path segment \`${segment}\` should be plural.`,
              `Path segment ${quote(segment)} is not plural`,
            ),
          )
    }
  },
}

/** Redocly's `no-identical-paths`: the keys of a `paths` object equal to an earlier one up to parameter names. */
export const identicalPaths = (
  request: NativeRuleRequest,
  paths: unknown,
  report: (key: string, message: string) => void,
): void => {
  const seen = new Map<string, string>()
  for (const key of keysOf(paths)) {
    const id = key.replace(/{.+?}/g, "{VARIABLE}")
    const existing = seen.get(id)
    if (existing === undefined) seen.set(id, key)
    else
      report(
        key,
        worded(
          request,
          `The path already exists which differs only by path parameter name(s): \`${existing}\` and \`${key}\`.`,
          `Path ${quote(key)} is identical to path ${quote(existing)} up to parameter names`,
        ),
      )
  }
}

const identicalBody = (request: NativeRuleRequest): RuleBody => ({
  on: ["oas:Paths"],
  check: (node, context) =>
    identicalPaths(request, node.value, (key, message) => context.report({ message, path: [key], onKey: true })),
})

export const DEFAULT_ORDER = ["get", "head", "post", "put", "patch", "delete", "options", "query", "trace"]

/** The `order` option (Redocly's error for one that is no array, as an invalid configuration: no rule is built). */
export const verbsOrder = (request: NativeRuleRequest): readonly unknown[] => {
  const order = option(request, "order") ?? DEFAULT_ORDER
  if (!Array.isArray(order))
    throw new AspecLintError("ruleset-invalid", "path-http-verbs-order `order` option must be an array")
  return order
}

/** The methods of a path item that come before a method `order` puts earlier. */
export const misordered = (
  request: NativeRuleRequest,
  order: readonly unknown[],
  item: unknown,
  report: (method: string, message: string) => void,
): void => {
  const methods = keysOf(item).filter((key) => order.includes(key))
  methods.slice(1).forEach((next, i) => {
    const previous = methods.at(i)
    if (order.indexOf(next) < order.indexOf(previous))
      report(
        next,
        worded(
          request,
          "Operation http verbs must be ordered.",
          `Operations are not in the expected order: ${quote(next)} comes before ${quote(previous)}`,
        ),
      )
  })
}

const verbsOrderBody = (request: NativeRuleRequest): RuleBody<ReturnType<typeof seenSet>> => {
  const order = verbsOrder(request)
  return {
    on: ["oas:PathItem"],
    create: seenSet,
    check: (node: ModelNode, context: NativeRuleContext, seen) => {
      if (seen.first(node.value))
        misordered(request, order, node.value, (method, message) =>
          context.report({ message, path: [method], onKey: true }),
        )
    },
  }
}

export const PATH_RULES = {
  "no-identical-paths": implementation("no-identical-paths", "no-identical-paths", identicalBody),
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
  "path-http-verbs-order": implementation("path-http-verbs-order", "path-http-verbs-order", verbsOrderBody, {
    order: DEFAULT_ORDER,
  }),
}
