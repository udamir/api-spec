// `server-variables`: the variables of a server URL are defined and used, a default is one of its enum, an enum is not
// empty. Chapter 15: merged, four facets (`undefined`, `unused`, `default-not-in-enum`, `empty-enum`) on every Server
// object (root, paths, operations, links, AsyncAPI components). Redocly's profile: `no-undefined-server-variable`
// (undefined and unused, every Server) and `no-server-variables-empty-enum` (the root servers, reported at `servers`).

import { getProp, isObject, type NativeRule } from "@aspec/lint-core"
import { objectRule, xWebhookServers, type ObjectCheck, type Problem } from "./operations.ts"
import {
  API,
  implementation,
  isRedocly,
  nativeRule,
  OPENAPI,
  REDOCLY_DOCS,
  resolveOptions,
  selects,
  type CheckedRule,
} from "./support.ts"
import type { NativeRuleRequest } from "./types.ts"
import { empty, quote, unused } from "../messages.ts"

const SERVER = ["oas:Server", "asyncapi:Server"]

/** The `{name}` variables of a URL template (Redocly's `/{[^}]+}/g`), repeats included. */
const urlVariables = (url: string): string[] => (url.match(/{[^}]+}/g) ?? []).map((match) => match.slice(1, -1))

/** The URL members of a server: `url`, or AsyncAPI 3's `host` and `pathname`. */
const templates = (server: unknown): { member: string; url: string }[] =>
  ["url", "host", "pathname"].flatMap((member) => {
    const url = getProp(server, member)
    return typeof url === "string" ? [{ member, url }] : []
  })

export interface Facets {
  readonly undefined: boolean
  readonly unused: boolean
  readonly defaultNotInEnum: boolean
  readonly emptyEnum: boolean
}

export const checkUsage = (server: unknown, facets: Facets, report: (problem: Problem) => void): void => {
  const urls = templates(server)
  const used = new Set(urls.flatMap(({ url }) => urlVariables(url)))
  const variables = getProp(server, "variables")
  const defined = isObject(variables) ? Object.keys(variables) : []
  if (facets.undefined)
    for (const { member, url } of urls)
      for (const name of new Set(urlVariables(url)))
        if (!defined.includes(name))
          report({ message: `Server variable ${quote(name)} used in ${quote(member)} is not defined`, path: [member] })
  if (facets.unused)
    for (const name of defined.filter((key) => !used.has(key)))
      report({
        message: unused("Server variable", name),
        path: ["variables", name],
        onKey: true,
        from: { path: [urls[0]?.member ?? "url"] },
      })
}

export const checkEnums = (server: unknown, facets: Facets, report: (problem: Problem) => void): void => {
  const variables = getProp(server, "variables")
  if (!isObject(variables)) return
  for (const [name, variable] of Object.entries(variables)) {
    const values = getProp(variable, "enum")
    if (!Array.isArray(values)) continue
    if (facets.emptyEnum && values.length === 0)
      report({ message: empty(`Server variable ${quote(name)}`, "enum"), path: ["variables", name, "enum"] })
    const fallback = getProp(variable, "default")
    if (facets.defaultNotInEnum && fallback !== undefined && values.length > 0 && !values.includes(fallback))
      report({
        message: `Default ${quote(fallback)} of server variable ${quote(name)} is not in its "enum"`,
        path: ["variables", name, "default"],
      })
  }
}

/** The facets a request selects. */
export const facetsOf = (request: NativeRuleRequest): Facets => ({
  undefined: selects(request, "undefined"),
  unused: selects(request, "unused"),
  defaultNotInEnum: selects(request, "default-not-in-enum"),
  emptyEnum: selects(request, "empty-enum"),
})

const nativeVariables = (request: NativeRuleRequest): NativeRule => {
  const facets = facetsOf(request)
  return nativeRule("server-variables", {
    on: SERVER,
    families: API,
    check: (node, context) => {
      const report = (problem: Problem): void => context.report(problem)
      checkUsage(node.value, facets, report)
      checkEnums(node.value, facets, report)
    },
  })
}

// ---------------------------------------------------------------------------------------------------------------
// Redocly
// ---------------------------------------------------------------------------------------------------------------

/** Redocly's `no-undefined-server-variable`. */
export const undefinedServerVariable: ObjectCheck = (server, report) => {
  const url = getProp(server, "url")
  if (!url || typeof url !== "string") return
  const used = urlVariables(url)
  const variables = getProp(server, "variables")
  const defined = isObject(variables) ? Object.keys(variables) : []
  for (const name of used)
    if (!defined.includes(name))
      report({ message: `The \`${name}\` variable is not defined in the \`variables\` objects.`, path: ["url"] })
  for (const name of defined)
    if (!used.includes(name))
      report({
        message: `The \`${name}\` variable is not used in the server's \`url\` field.`,
        path: ["variables", name],
        onKey: true,
        from: { path: ["url"] },
      })
}

type EnumError = "empty" | "invalidDefaultValue"

/** Redocly's `checkEnumVariables` of one server. */
const enumErrors = (server: unknown): EnumError[] => {
  const variables = getProp(server, "variables")
  if (isObject(variables) && Object.keys(variables).length === 0) return []
  return (isObject(variables) ? Object.values(variables) : []).flatMap(variableErrors)
}

/** Redocly's checks of one variable: an empty `enum`, a `default` outside it. */
const variableErrors = (variable: unknown): EnumError[] => {
  const values = getProp(variable, "enum")
  if (!values) return []
  const errors: EnumError[] = Array.isArray(values) && values.length === 0 ? ["empty"] : []
  const fallback = getProp(variable, "default")
  if (fallback && Array.isArray(values) && !values.includes(fallback)) errors.push("invalidDefaultValue")
  return errors
}

const ENUM_MESSAGES: Readonly<Record<EnumError, string>> = {
  empty: "Server variable with `enum` must be a non-empty array.",
  invalidDefaultValue: "Server variable define `enum` and `default`. `enum` must include default value",
}

/** Redocly's `no-server-variables-empty-enum`: the root servers, every problem at `servers`. */
/** Redocly's `no-server-variables-empty-enum` of a document's root servers, every problem at `servers`. */
export const checkRootEnums = (root: unknown, report: (problem: Problem) => void): void => {
  const servers = getProp(root, "servers")
  if (!servers || (Array.isArray(servers) && servers.length === 0)) return
  const errors = Array.isArray(servers) ? servers.flatMap(enumErrors) : enumErrors(servers)
  for (const error of errors) report({ message: ENUM_MESSAGES[error], path: ["servers"], onKey: true })
}

const emptyEnum = (): CheckedRule =>
  nativeRule("server-variables", {
    on: ["oas:Document"],
    families: OPENAPI,
    documentationUrl: `${REDOCLY_DOCS}/oas/no-server-variables-empty-enum`,
    check: (node, context) => checkRootEnums(node.value, (problem) => context.report(problem)),
  })

/** Both Redocly rules as one IR rule (a canonical id under `--compat redocly`). */
const combined = (first: CheckedRule, second: CheckedRule): NativeRule => {
  const document = (first.on ?? []).includes("oas:Document")
  return {
    ...first,
    on: [...new Set([...(first.on ?? []), ...(second.on ?? [])])],
    check: (node, context) => {
      const isDocument = node.kind === "oas:Document"
      if (!isDocument || document) first.check(node, context, undefined)
      if (isDocument) second.check(node, context, undefined)
    },
  }
}

const redoclyVariables = (request: NativeRuleRequest): NativeRule => {
  const alias = request.alias ?? null
  if (alias === "no-server-variables-empty-enum") return emptyEnum()
  const undefinedRule = objectRule(request, {
    name: "server-variables",
    on: ["oas:Server"],
    families: OPENAPI,
    documentationUrl: `${REDOCLY_DOCS}/oas/no-undefined-server-variable`,
    check: undefinedServerVariable,
    xWebhooks: xWebhookServers,
  })
  return alias === "no-undefined-server-variable" ? undefinedRule : combined(undefinedRule, emptyEnum())
}

export const serverVariables = implementation({
  create: (request: NativeRuleRequest): NativeRule => {
    resolveOptions(request, {}, {})
    return isRedocly(request) ? redoclyVariables(request) : nativeVariables(request)
  },
})
