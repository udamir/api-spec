// References (C4b): `no-unresolved-refs` (every unresolved `$ref` site of the bundle, F7, D-62; and discriminator
// mapping values naming no schema), `no-$ref-siblings` (Redocly's type-aware check: members next to a Reference
// Object's `$ref`, every file of the bundle) and `spec-strict-refs` (`$ref` only where the specification allows a
// Reference Object). Redocly 2.87.0 `rules/common/{no-unresolved-refs,spec-ref-siblings,spec-strict-refs}.ts`,
// `rules/oas3/spec-ref-siblings.ts` (MIT, see NOTICE).

import { getPath, getProp, getString, type JsonPath, type ModelNode, type NativeRuleContext } from "@aspec/lint-core"
import { notAllowed, quote, unresolved } from "../messages.ts"
import { implementation, isRedocly, keysOf, oasVersion, rawNode, refTarget, resolveRef, worded } from "./support.ts"
import type { NativeRuleRequest, RuleBody } from "./types.ts"
import { seenSet } from "./walk.ts"

/** Redocly's `isMappingRef`: a mapping value written as a reference, not a schema name. */
export const isMappingRef = (value: string): boolean =>
  value.startsWith("#") ||
  /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ||
  value.startsWith("./") ||
  value.startsWith("../") ||
  value.includes("/") ||
  /\.(ya?ml|json)$/i.test(value)

/** Redocly's wording of a file that cannot be read (Node's error message without `, open`). */
export const redoclyMessage = (ref: string, message: string): string =>
  ref.startsWith("#")
    ? "Can't resolve $ref"
    : `Can't resolve $ref: ${message.replace(/^(ENOENT: no such file or directory), open (.*)$/s, "$1 $2")}`

/**
 * Redocly does not walk into specification extensions (but types OpenAPI 3.0 `x-webhooks`); a `$ref` that is an
 * extension's whole value is a site it visits.
 */
export const inExtension = (path: JsonPath): boolean =>
  path.some(
    (segment, i) => String(segment).startsWith("x-") && i < path.length - 1 && !(i === 0 && segment === "x-webhooks"),
  )

/** Redocly does not resolve a `$ref` written in an example value (`example`, an Example Object's `value`). */
export const inExample = (path: JsonPath): boolean =>
  path.some(
    (segment, i) =>
      (segment === "example" && path[i - 1] !== "properties") || (segment === "value" && path[i - 2] === "examples"),
  )

const unresolvedBody = (request: NativeRuleRequest): RuleBody => ({
  on: ["oas:Discriminator"],
  families: ["openapi", "asyncapi", "arazzo"],
  reportsUnresolvedReferences: true,
  check: (node, context) => {
    const mapping = getProp(node.value, "mapping")
    const names = keysOf(getProp(getProp(context.root, "components"), "schemas"))
    for (const name of keysOf(mapping)) {
      const value = getProp(mapping, name)
      const text = String(value)
      if (typeof value === "string" && isMappingRef(value)) {
        if (value.startsWith("#") && refTarget(context.root, value) === undefined)
          context.report({ message: worded(request, "Can't resolve $ref", unresolved(value)), path: ["mapping", name] })
      } else if (!names.includes(text))
        context.report({
          message: worded(
            request,
            `Discriminator mapping value '${text}' does not point to an existing schema component.`,
            `Discriminator mapping value ${quote(value)} does not name a schema component`,
          ),
          path: ["mapping", name],
        })
    }
  },
  finalize: (_state, context) => {
    for (const site of context.unresolvedReferences?.() ?? []) {
      if (isRedocly(request) && (inExtension(site.path) || inExample(site.path))) continue
      context.report({
        message: isRedocly(request) ? redoclyMessage(site.ref, site.message) : unresolved(site.ref),
        location: { source: site.source, path: site.path },
      })
    }
  },
})

/** The kind of the position a Reference node is at: its target's kind, or a path item position without one. */
const positionKind = (node: ModelNode, target: ModelNode | undefined): string | undefined => {
  if (target !== undefined) return target.kind
  const parent = node.parent()
  return parent?.kind === "oas:Paths" || parent?.kind === "oas:Callback" ? "oas:PathItem" : undefined
}

interface SiblingsState {
  /** Reference nodes waiting for their target (the next node the crawl visits below them). */
  readonly pending: Map<ModelNode, true>
}

/** A member next to a `$ref`. */
export const sibling = (redocly: boolean, member: string): string =>
  redocly
    ? `Property \`${member}\` is not expected here because it is defined alongside \`$ref\`.`
    : notAllowed(`${quote(member)} next to "$ref"`)

const siblingsCheck = (
  reference: ModelNode,
  kind: string | undefined,
  context: NativeRuleContext,
  redocly: boolean,
): void => {
  if (kind === "oas:PathItem") return
  const version = oasVersion(context.root)
  const loose = version === "oas3_1" || version === "oas3_2"
  if (loose && kind === "oas:Schema") return
  for (const key of keysOf(reference.value)) {
    if (key === "$ref" || (loose && (key === "summary" || key === "description"))) continue
    context.report({
      message: sibling(redocly, key),
      at: reference,
      path: [key],
      onKey: true,
    })
  }
}

/** Members next to `$ref` in an `x-` member Redocly types as a specification extension. */
const extensionSiblings = (node: ModelNode, context: NativeRuleContext, redocly: boolean): void => {
  for (const key of keysOf(node.value)) {
    const value = getProp(node.value, key)
    if (!key.startsWith("x-") || getString(value, "$ref") === undefined) continue
    for (const member of keysOf(value))
      if (member !== "$ref")
        context.report({
          message: sibling(redocly, member),
          path: [key, member],
          onKey: true,
        })
  }
}

/** Map members Redocly types (`SchemaProperties`, `MediaTypesMap`, ...): a `$ref` there is a reference to a map. */
export const MAP_MEMBERS = new Set([
  "properties",
  "patternProperties",
  "content",
  "headers",
  "examples",
  "links",
  "callbacks",
  "encoding",
  "variables",
  "schemas",
  "parameters",
  "requestBodies",
  "securitySchemes",
  "pathItems",
  "mediaTypes",
  "definitions",
  "securityDefinitions",
])

/** A map member written as a `$ref`: in the bundle, or as written where bundling merged the target in (F4). */
interface MapReference {
  readonly key: string
  /** The object holding the `$ref` as written, and where (undefined: the bundle's own object). */
  readonly written?: { readonly value: unknown; readonly source: string | null; readonly path: JsonPath }
}

/** The map members of a node written as a `$ref` (the model makes no node of a map). */
const mapReferences = (node: ModelNode, context: NativeRuleContext): MapReference[] =>
  keysOf(node.value).flatMap((key): MapReference[] => {
    if (!MAP_MEMBERS.has(key)) return []
    if (getString(getProp(node.value, key), "$ref") !== undefined) return [{ key }]
    const written = context.writtenRef?.([...node.path, key])
    if (written === undefined) return []
    const value =
      written.source === context.document.source ? getPath(context.document.data, written.path) : { $ref: written.ref }
    return [{ key, written: { value, source: written.source, path: written.path } }]
  })

const mapSiblings = (node: ModelNode, context: NativeRuleContext, redocly: boolean): void => {
  const loose = ["oas3_1", "oas3_2"].includes(oasVersion(context.root) ?? "")
  for (const { key, written } of mapReferences(node, context))
    for (const member of keysOf(written === undefined ? getProp(node.value, key) : written.value))
      if (member !== "$ref" && !(loose && (member === "summary" || member === "description")))
        context.report({
          message: sibling(redocly, member),
          onKey: true,
          ...(written === undefined
            ? { path: [key, member] }
            : { location: { source: written.source, path: [...written.path, member] } }),
        })
}

const isReference = (node: ModelNode): boolean => node.kind === "oas:Reference" || node.kind === "asyncapi:Reference"

/** Each Reference node, with the kind of its target once the crawl reaches it (or at the end without one). */
const siblingsBody = (request: NativeRuleRequest): RuleBody<SiblingsState> => {
  const redocly = isRedocly(request)
  return {
    on: ["Api", "oas:Reference", "asyncapi:Reference", ...TARGET_KINDS],
    families: ["openapi", "asyncapi"],
    create: () => ({ pending: new Map() }),
    check: (node, context, state) => {
      extensionSiblings(node, context, redocly)
      mapSiblings(node, context, redocly)
      const site = rawNode(node)
      if (site !== node && state.pending.delete(site)) siblingsCheck(site, positionKind(site, node), context, redocly)
      if (isReference(node)) state.pending.set(node, true)
    },
    finalize: (state, context) => {
      for (const reference of state.pending.keys())
        siblingsCheck(reference, positionKind(reference, undefined), context, redocly)
    },
  }
}

/** Every kind a Reference node can point to. */
export const TARGET_KINDS = [
  "oas:Info",
  "oas:Contact",
  "oas:License",
  "oas:Tag",
  "oas:ExternalDocs",
  "oas:Paths",
  "oas:PathItem",
  "oas:Operation",
  "oas:Parameter",
  "oas:Items",
  "oas:Responses",
  "oas:Response",
  "oas:Header",
  "oas:Schema",
  "oas:XML",
  "oas:SecurityScheme",
  "oas:OAuthFlows",
  "oas:OAuthFlow",
  "oas:SecurityRequirement",
  "oas:Server",
  "oas:ServerVariable",
  "oas:RequestBody",
  "oas:MediaType",
  "oas:Encoding",
  "oas:Example",
  "oas:Link",
  "oas:Callback",
  "oas:Components",
  "oas:Discriminator",
  "asyncapi:Info",
  "asyncapi:Contact",
  "asyncapi:License",
  "asyncapi:Tag",
  "asyncapi:ExternalDocs",
  "asyncapi:Server",
  "asyncapi:ServerVariable",
  "asyncapi:Channel",
  "asyncapi:Operation",
  "asyncapi:OperationTrait",
  "asyncapi:Message",
  "asyncapi:MessageTrait",
  "asyncapi:MessageExample",
  "asyncapi:Parameter",
  "asyncapi:CorrelationId",
  "asyncapi:Schema",
  "asyncapi:Bindings",
  "asyncapi:SecurityScheme",
  "asyncapi:SecurityRequirement",
  "asyncapi:OAuthFlows",
  "asyncapi:OAuthFlow",
  "asyncapi:Components",
  "asyncapi:Reply",
  "asyncapi:ReplyAddress",
]

/** Positions where OpenAPI allows a Reference Object (and a 3.2 `content` entry). */
export const REF_ALLOWED = new Set([
  "oas:Schema",
  "oas:Response",
  "oas:Parameter",
  "oas:RequestBody",
  "oas:Example",
  "oas:Header",
  "oas:SecurityScheme",
  "oas:Link",
  "oas:Callback",
  "oas:PathItem",
])

/** A `$ref` written where the node is: in the bundle (a Reference node), or written and inlined by bundling. */
const writtenAt = (
  node: ModelNode,
  context: NativeRuleContext,
): { source: string | null; path: (string | number)[] } | undefined => {
  const site = rawNode(node)
  const written = context.writtenRef?.(site)
  return written === undefined ? undefined : { source: written.source, path: [...written.path, "$ref"] }
}

/** Redocly's `any` visitor sees an object once per node type: the first `$ref` site of each target. */
type Seen = Map<string, ReturnType<typeof seenSet>>

const firstOf = (seen: Seen, kind: string, value: unknown): boolean => {
  const set = seen.get(kind) ?? seenSet()
  seen.set(kind, set)
  return set.first(value)
}

/** Redocly types every `x-` member as a specification extension: a `$ref` object there is not allowed either. */
const extensionRefs = (node: ModelNode, context: NativeRuleContext, seen: Seen, message: string): void => {
  for (const key of keysOf(node.value)) {
    const value = getProp(node.value, key)
    // Redocly's `any` visitor sees only references that resolve, each target once
    const target = getString(value, "$ref") === undefined ? undefined : resolveRef(context.root, value)
    if (key.startsWith("x-") && target !== undefined && firstOf(seen, "x-", target.value))
      context.report({ message, path: [key, "$ref"], onKey: true })
  }
}

const strictBody = (request: NativeRuleRequest): RuleBody<Seen> => ({
  on: ["oas:Document", ...TARGET_KINDS.filter((kind) => kind.startsWith("oas:"))],
  create: () => new Map(),
  check: (node, context, seen) => {
    const message = worded(request, "Field $ref is not expected here.", notAllowed('"$ref"', "in this position"))
    extensionRefs(node, context, seen, message)
    for (const { key, written } of mapReferences(node, context))
      context.report({
        message,
        onKey: true,
        ...(written === undefined
          ? { path: [key, "$ref"] }
          : { location: { source: written.source, path: [...written.path, "$ref"] } }),
      })
    if (!firstOf(seen, node.kind, node.value)) return
    const allowed =
      REF_ALLOWED.has(node.kind) || (node.kind === "oas:MediaType" && oasVersion(context.root) === "oas3_2")
    if (allowed) return
    const site = rawNode(node)
    const written = writtenAt(node, context)
    if (written !== undefined) context.report({ message, location: written, onKey: true })
    else if (site !== node) context.report({ message, at: site, path: ["$ref"], onKey: true })
  },
})

export const REFERENCE_RULES = {
  "no-unresolved-refs": implementation("no-unresolved-refs", "no-unresolved-refs", unresolvedBody),
  "no-$ref-siblings": implementation("no-$ref-siblings", "spec-ref-siblings", siblingsBody),
  "spec-strict-refs": implementation("spec-strict-refs", "spec-strict-refs", strictBody),
}
