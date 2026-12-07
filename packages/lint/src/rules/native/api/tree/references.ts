// References (C4b): `no-unresolved-refs` (every unresolved `$ref` site of the bundle, F7, D-62, from `ctx.bundle`; and
// discriminator mapping values naming no schema), `no-$ref-siblings` (Redocly's type-aware check: members next to a
// Reference Object's `$ref`, every file of the bundle, by the kind of its target, `node.ref().targetKind`) and
// `spec-strict-refs` (`$ref` only where the specification allows a Reference Object: each object once per kind, the
// written `$ref` asked only at objects of the kinds that allow none). Each visit reads an object's keys once for the
// members next to a `$ref` in its extensions and maps. Redocly 2.87.0
// `rules/common/{no-unresolved-refs,spec-ref-siblings,spec-strict-refs}.ts`, `rules/oas3/spec-ref-siblings.ts` (MIT,
// see NOTICE).

import {
  defineRule,
  getPath,
  getProp,
  getString,
  type BundleFacts,
  type FileLocation,
  type JsonPath,
  type NodeView,
  type RuleContext,
  type RuleDefinition,
} from "../../../../core/index.ts"
import { notAllowed, quote, unresolved } from "../../messages.ts"
import {
  inExample,
  inExtension,
  isMappingRef,
  MAP_MEMBERS,
  redoclyMessage,
  REF_ALLOWED,
  sibling,
  TARGET_KINDS,
} from "../references.ts"
import { isRedocly, keysOf, oasVersion, refTarget, resolveRef, worded } from "../support.ts"
import type { NativeRuleImplementation, NativeRuleRequest } from "../types.ts"
import { referencedFrom, rootOf } from "./nav.ts"
import { implementation } from "./port.ts"

/** The document of a run, from its first visit (the root: kind visits are in document pre-order). */
interface Rooted {
  root: unknown
  started: boolean
}

const rootIn = (node: NodeView, state: Rooted): unknown => {
  if (!state.started) {
    state.started = true
    state.root = node.value
  }
  return state.root
}

/** OpenAPI 3.1 and 3.2 allow `summary` and `description` next to `$ref`. */
const isLoose = (root: unknown): boolean => {
  const version = oasVersion(root)
  return version === "oas3_1" || version === "oas3_2"
}

/** A map member written as a `$ref` where bundling merged the target in (F4): the object as written, and where. */
interface WrittenMap {
  readonly value: unknown
  readonly source: string | null
  readonly path: JsonPath
}

/** The `$ref` written at a map member the bundle holds without one (only a bundle of several files has such). */
const writtenMap = (node: NodeView, key: string, bundle: BundleFacts | undefined): WrittenMap | undefined => {
  if (bundle === undefined || !bundle.bundled) return undefined
  const written = bundle.writtenRef([...node.path, key])
  if (written === undefined) return undefined
  const value = written.source === bundle.source ? getPath(bundle.data, written.path) : { $ref: written.ref }
  return { value, source: written.source, path: written.path }
}

const location = (written: WrittenMap, member: string): FileLocation => ({
  source: written.source,
  path: [...written.path, member],
})

// ---------------------------------------------------------------- no-$ref-siblings

interface SiblingsState extends Rooted {
  loose: boolean
}

/** A member next to `$ref` that the version allows (`summary` and `description` in OpenAPI 3.1 and 3.2). */
const nextToRef = (name: string, loose: boolean): boolean =>
  name === "$ref" || (loose && (name === "summary" || name === "description"))

/** Reports the members of a `$ref` object besides `$ref` (and what the version allows). */
const reportSiblings = (members: unknown, loose: boolean, report: (name: string) => void): void => {
  for (const name of keysOf(members)) if (!nextToRef(name, loose)) report(name)
}

/** The members next to `$ref` in an object's extensions and in its maps written as a `$ref`. */
const memberSiblings = (node: NodeView, ctx: RuleContext<SiblingsState>, redocly: boolean): void => {
  const value = node.value
  for (const key of keysOf(value)) {
    const extension = key.startsWith("x-")
    if (!extension && !MAP_MEMBERS.has(key)) continue
    const member = getProp(value, key)
    const loose = !extension && ctx.state.loose
    if (getString(member, "$ref") !== undefined)
      reportSiblings(member, loose, (name) =>
        ctx.report({ message: sibling(redocly, name), path: [key, name], onKey: true }),
      )
    else {
      const written = extension ? undefined : writtenMap(node, key, ctx.bundle)
      if (written !== undefined)
        reportSiblings(written.value, loose, (name) =>
          ctx.report({ message: sibling(redocly, name), onKey: true, location: location(written, name) }),
        )
    }
  }
}

/** The kind of the position a Reference Object is at: its target's, or a path item's without one. */
const positionKind = (node: NodeView): string | undefined => {
  const kind = node.ref()?.targetKind
  if (kind !== undefined) return kind
  const parent = node.parent()?.kind
  return parent === "oas:Paths" || parent === "oas:Callback" ? "oas:PathItem" : undefined
}

/** A Reference Object at its site: its members besides `$ref`, unless its target's kind allows them. */
const siteSiblings = (node: NodeView, ctx: RuleContext<SiblingsState>, redocly: boolean): void => {
  const kind = positionKind(node)
  const loose = ctx.state.loose
  if (kind === "oas:PathItem" || (loose && kind === "oas:Schema")) return
  reportSiblings(node.value, loose, (key) => ctx.report({ message: sibling(redocly, key), path: [key], onKey: true }))
}

const siblingsPort = (request: NativeRuleRequest): RuleDefinition => {
  const redocly = isRedocly(request)
  return defineRule<SiblingsState>({
    id: "no-$ref-siblings",
    severity: "warn",
    families: ["openapi", "asyncapi"],
    kinds: ["Api", "oas:Reference", "asyncapi:Reference", ...TARGET_KINDS],
    once: false,
    create: () => ({ root: undefined, started: false, loose: false }),
    visit: (node, ctx) => {
      const state = ctx.state
      if (!state.started) state.loose = isLoose(rootIn(node, state))
      memberSiblings(node, ctx, redocly)
      if (node.kind === "oas:Reference" || node.kind === "asyncapi:Reference") siteSiblings(node, ctx, redocly)
    },
  })
}

// ---------------------------------------------------------------- spec-strict-refs

interface StrictState extends Rooted {
  /** The objects seen per kind (`x-` for extension targets): Redocly's `any` visitor sees each once per type. */
  readonly seen: Map<string, WeakSet<object>>
}

const firstOf = (state: StrictState, kind: string, value: unknown): boolean => {
  if (typeof value !== "object" || value === null) return false
  let set = state.seen.get(kind)
  if (set === undefined) state.seen.set(kind, (set = new WeakSet()))
  if (set.has(value)) return false
  set.add(value)
  return true
}

/** `$ref` objects in extensions (each resolving target once) and maps written as a `$ref`. */
const strictMembers = (node: NodeView, ctx: RuleContext<StrictState>, message: string, root: unknown): void => {
  const value = node.value
  for (const key of keysOf(value)) {
    const member = getProp(value, key)
    if (key.startsWith("x-")) {
      // Redocly's `any` visitor sees only references that resolve, each target once
      const target = getString(member, "$ref") === undefined ? undefined : resolveRef(root, member)
      if (target !== undefined && firstOf(ctx.state, "x-", target.value))
        ctx.report({ message, path: [key, "$ref"], onKey: true })
      continue
    }
    if (!MAP_MEMBERS.has(key)) continue
    if (getString(member, "$ref") !== undefined) ctx.report({ message, path: [key, "$ref"], onKey: true })
    else {
      const written = writtenMap(node, key, ctx.bundle)
      if (written !== undefined) ctx.report({ message, onKey: true, location: location(written, "$ref") })
    }
  }
}

/** An object of a kind that allows no Reference Object, reached through a `$ref` (or written as one in its file). */
const strictTarget = (node: NodeView, ctx: RuleContext<StrictState>, message: string, root: unknown): void => {
  const allowed = REF_ALLOWED.has(node.kind) || (node.kind === "oas:MediaType" && oasVersion(root) === "oas3_2")
  if (allowed || !firstOf(ctx.state, node.kind, node.value)) return
  const site = referencedFrom(node) ?? node
  const written = ctx.bundle?.writtenRef(site.path)
  if (written !== undefined)
    ctx.report({ message, location: { source: written.source, path: [...written.path, "$ref"] }, onKey: true })
  else if (site !== node) ctx.report({ message, at: site.path, path: ["$ref"], onKey: true })
}

const strictPort = (request: NativeRuleRequest): RuleDefinition => {
  const message = worded(request, "Field $ref is not expected here.", notAllowed('"$ref"', "in this position"))
  return defineRule<StrictState>({
    id: "spec-strict-refs",
    severity: "warn",
    families: ["openapi"],
    kinds: ["oas:Document", ...TARGET_KINDS.filter((kind) => kind.startsWith("oas:"))],
    once: false,
    create: () => ({ root: undefined, started: false, seen: new Map() }),
    visit: (node, ctx) => {
      const root = rootIn(node, ctx.state)
      strictMembers(node, ctx, message, root)
      strictTarget(node, ctx, message, root)
    },
  })
}

// ---------------------------------------------------------------- no-unresolved-refs

/** Discriminator mapping values that name no schema or whose local `$ref` does not resolve. */
const mappingProblems = (node: NodeView, ctx: RuleContext, request: NativeRuleRequest): void => {
  const root = rootOf(node)
  const mapping = getProp(node.value, "mapping")
  const names = keysOf(getProp(getProp(root, "components"), "schemas"))
  for (const name of keysOf(mapping)) {
    const value = getProp(mapping, name)
    const text = String(value)
    if (typeof value === "string" && isMappingRef(value)) {
      if (value.startsWith("#") && refTarget(root, value) === undefined)
        ctx.report({ message: worded(request, "Can't resolve $ref", unresolved(value)), path: ["mapping", name] })
    } else if (!names.includes(text))
      ctx.report({
        message: worded(
          request,
          `Discriminator mapping value '${text}' does not point to an existing schema component.`,
          `Discriminator mapping value ${quote(value)} does not name a schema component`,
        ),
        path: ["mapping", name],
      })
  }
}

const unresolvedPort = (request: NativeRuleRequest): RuleDefinition => {
  const redocly = isRedocly(request)
  return defineRule({
    id: "no-unresolved-refs",
    severity: "warn",
    families: ["openapi", "asyncapi", "arazzo"],
    kinds: ["oas:Discriminator"],
    once: false,
    visit: (node, ctx) => mappingProblems(node, ctx, request),
    finalize: (ctx) => {
      for (const site of ctx.bundle?.unresolved() ?? []) {
        if (redocly && (inExtension(site.path) || inExample(site.path))) continue
        ctx.report({
          message: redocly ? redoclyMessage(site.ref, site.message) : unresolved(site.ref),
          location: { source: site.source, path: site.path },
        })
      }
    },
  })
}

export const REFERENCE_RULES: Readonly<Record<string, NativeRuleImplementation>> = {
  "no-unresolved-refs": implementation("no-unresolved-refs", "no-unresolved-refs", unresolvedPort, {
    families: ["openapi", "asyncapi", "arazzo"],
    reportsUnresolvedReferences: true,
  }),
  "no-$ref-siblings": implementation("no-$ref-siblings", "spec-ref-siblings", siblingsPort, {
    families: ["openapi", "asyncapi"],
  }),
  "spec-strict-refs": implementation("spec-strict-refs", "spec-strict-refs", strictPort),
}
