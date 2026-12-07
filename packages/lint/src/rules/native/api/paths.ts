// The checks of the path rules (C4b, `./tree/paths.ts`): `no-identical-paths`, `path-declarations-must-exist`,
// `path-keys-no-trailing-slash`, `path-not-include-query` (common predicates), `no-http-verbs-in-paths`,
// `paths-kebab-case`, `path-segment-plural`, `path-http-verbs-order` (Redocly's): a check of one path key, where
// Redocly reports it and which path items it visits, and the checks of a `paths` object and of a path item. Redocly
// 2.87.0 `rules/common/{no-identical-paths,path-declaration-must-exist,no-path-trailing-slash,path-not-include-query,
// no-http-verbs-in-paths,paths-kebab-case,path-segment-plural,path-http-verbs-order}.ts` (MIT, see NOTICE).

import { AspecLintError } from "../../../core/index.ts"
import { notCase, quote } from "../messages.ts"
import { isSingular } from "./pluralize.ts"
import { isRedocly, keysOf, option, stringsOption, worded } from "./support.ts"
import type { NativeRuleRequest } from "./types.ts"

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
