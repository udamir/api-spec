// `no-unsafe-markdown`: descriptions (and titles) carry no script tags, `eval(`, HTML event handlers or `javascript:`
// URLs. Chapter 15: merged, every facet on (Spectral's `<script` and `eval(` on `description` and `title`, Redocly's
// event handlers and `javascript:` URLs), on every object of the API the model knows. Redocly's profile: its three
// checks on `description` of every object of its type trees, `x-webhooks` of OpenAPI 3.0 under its vendor facet.

import { getProp, isObject, type JsonPath, type NativeRule } from "@aspec/lint-core"
import {
  API,
  implementation,
  isRedocly,
  lintsXWebhooks,
  nativeRule,
  REDOCLY_DOCS,
  resolveOptions,
  selects,
} from "./support.ts"
import { quote } from "../messages.ts"
import type { NativeRuleRequest } from "./types.ts"

const OAS_KINDS = [
  "Info",
  "Tag",
  "ExternalDocs",
  "Server",
  "ServerVariable",
  "Paths",
  "PathItem",
  "Operation",
  "Parameter",
  "RequestBody",
  "Response",
  "Responses",
  "Header",
  "MediaType",
  "Encoding",
  "Schema",
  "Example",
  "Link",
  "Callback",
  "SecurityScheme",
  "OAuthFlows",
  "OAuthFlow",
  "Components",
  "Contact",
  "License",
  "Items",
].map((kind) => `oas:${kind}`)

const ASYNCAPI_KINDS = [
  "Info",
  "Tag",
  "ExternalDocs",
  "Server",
  "ServerVariable",
  "Channel",
  "Operation",
  "OperationTrait",
  "Message",
  "MessageTrait",
  "MessageExample",
  "Parameter",
  "Schema",
  "SecurityScheme",
  "OAuthFlows",
  "OAuthFlow",
  "CorrelationId",
  "Reply",
  "ReplyAddress",
  "Components",
  "Contact",
  "License",
  "Bindings",
].map((kind) => `asyncapi:${kind}`)

/** The kinds whose members the rule checks, with the documents. */
export const MARKDOWN_KINDS = [...OAS_KINDS, ...ASYNCAPI_KINDS, "oas:Document", "asyncapi:Document"]

interface Facet {
  readonly name: string
  readonly pattern: RegExp
  readonly native: string
  readonly redocly?: string
}

const FACETS: readonly Facet[] = [
  {
    name: "script",
    pattern: /<script/i,
    native: 'contains a "<script>" tag',
    redocly: "Markdown descriptions must not contain '<script>' tags.",
  },
  { name: "eval", pattern: /eval\(/, native: 'contains "eval("' },
  {
    name: "event-handler",
    pattern: /<[a-z][^>]*\bon[a-z]+\s*=/i,
    native: "contains an HTML event handler attribute",
    redocly: "Markdown descriptions must not contain HTML event handler attributes.",
  },
  {
    name: "javascript-url",
    pattern: /(?:\]\(\s*|\b(?:href|src)\s*=\s*["']?\s*)javascript:/i,
    native: 'contains a "javascript:" URL',
    redocly: "Markdown descriptions must not contain 'javascript:' URLs.",
  },
]

/** Redocly's script check: `<script` as a whole word. */
const REDOCLY_SCRIPT = /<script\b/i

export type Report = (message: string, path: JsonPath) => void

export interface Markdown {
  readonly members: readonly string[]
  readonly checks: readonly { readonly pattern: RegExp; readonly message: (member: string) => string }[]
}

export const checkObject = (value: unknown, markdown: Markdown, report: Report): void => {
  for (const member of markdown.members) {
    const text = getProp(value, member)
    if (typeof text !== "string") continue
    for (const check of markdown.checks) if (check.pattern.test(text)) report(check.message(member), [member])
  }
}

/** Members whose values are free-form data, not objects of the API (examples, defaults, enumerations). */
const FREE_FORM = new Set(["example", "examples", "default", "enum", "const", "value"])

/** Every object below an `x-webhooks` value with Redocly's members checked (free-form values skipped). */
const walk = (value: unknown, path: JsonPath, visit: (value: unknown, path: JsonPath) => void): void => {
  if (Array.isArray(value)) value.forEach((item: unknown, i) => walk(item, [...path, i], visit))
  if (!isObject(value)) return
  visit(value, path)
  for (const [key, child] of Object.entries(value)) if (!FREE_FORM.has(key)) walk(child, [...path, key], visit)
}

/** The objects of an OpenAPI 3.0 document's `x-webhooks` checked as Redocly does. */
export const checkXWebhooks = (root: unknown, markdown: Markdown, report: Report): void => {
  const hooks = getProp(root, "x-webhooks")
  if (!String(getProp(root, "openapi")).startsWith("3.0")) return
  walk(hooks, ["x-webhooks"], (value, path) =>
    checkObject(value, markdown, (message, member) => report(message, [...path, ...member])),
  )
}

export const markdownOf = (request: NativeRuleRequest): Markdown => {
  const redocly = isRedocly(request)
  const checks = FACETS.flatMap((facet) => {
    const message = redocly ? facet.redocly : facet.native
    if (message === undefined || !selects(request, facet.name)) return []
    const pattern = redocly && facet.name === "script" ? REDOCLY_SCRIPT : facet.pattern
    return [{ pattern, message: (member: string) => (redocly ? message : `${quote(member)} ${message}`) }]
  })
  return { members: redocly ? ["description"] : ["description", "title"], checks }
}

export const noUnsafeMarkdown = implementation({
  create: (request: NativeRuleRequest): NativeRule => {
    resolveOptions(request, {}, {})
    const markdown = markdownOf(request)
    const xWebhooks = lintsXWebhooks(request)
    return nativeRule("no-unsafe-markdown", {
      on: MARKDOWN_KINDS,
      families: API,
      documentationUrl: isRedocly(request) ? `${REDOCLY_DOCS}/common/no-unsafe-markdown` : null,
      check: (node, context) => {
        const report: Report = (message, path) => context.report({ message, path })
        checkObject(node.value, markdown, report)
        if (xWebhooks && node.kind === "oas:Document") checkXWebhooks(node.value, markdown, report)
      },
    })
  },
})
