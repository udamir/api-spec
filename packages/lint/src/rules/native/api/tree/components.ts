// Components (C4b): collectors whose state the walk fills and whose reports `finalize` makes (the checks are
// `../components.ts`' and `../name-unique.ts`'). `no-unused-components` natively collects the `$ref`s, discriminator
// mappings and security requirements written anywhere with a `"/**"` path rule (the walk shared by every `"/**"` rule);
// under the Redocly profile it collects those of the kinds Redocly's walk visits. `component-name-unique` registers the
// entry's components at the document and each definition reached through a `$ref` (or inlined by bundling); a node
// written in the bundle as it is needs no lookup of a written `$ref` unless the bundle holds content of other files.

import {
  defineRule,
  fromPointer,
  getProp,
  getString,
  isObject,
  type PathTree,
  type BundleFacts,
  type JsonPath,
  type NodeView,
  type RuleContext,
  type RuleDefinition,
  type WrittenReference,
} from "../../../../core/index.ts"
import {
  markMapping,
  markReference,
  nativeUnused,
  REDOCLY_KINDS,
  redoclyUnused,
  type RedoclyState,
} from "../components.ts"
import { COMPONENT_KINDS, define, notUnique, register, uniqueState, type Facts, type State } from "../name-unique.ts"
import { isRedocly, keysOf } from "../support.ts"
import type { NativeRuleImplementation, NativeRuleRequest } from "../types.ts"
import { referencedFrom } from "./nav.ts"
import { implementation } from "./port.ts"

// ---------------------------------------------------------------- no-unused-components

interface UnusedState extends RedoclyState {
  root: unknown
}

const redoclyVisit = (node: NodeView, ctx: RuleContext<UnusedState>): void => {
  const state = ctx.state
  if (node.kind === "oas:Discriminator") markMapping(node.value, state.root, state.used)
  else if (node.kind === "oas:SecurityRequirement") for (const name of keysOf(node.value)) state.schemes.add(name)
  else markReference(node, state.root, state.used)
}

const redoclyUnusedPort = (): RuleDefinition =>
  defineRule<UnusedState>({
    id: "no-unused-components",
    severity: "warn",
    families: ["openapi"],
    once: false,
    kinds: {
      "oas:Document": (node, ctx) => {
        ctx.state.root = node.value
      },
      ...Object.fromEntries(REDOCLY_KINDS.map((kind) => [kind, redoclyVisit])),
    },
    create: () => ({ root: undefined, used: new Set(), schemes: new Set() }),
    finalize: (ctx) => redoclyUnused(ctx.state.root, ctx.state, (problem) => ctx.report(problem)),
  })

interface Scan {
  root: unknown
  readonly refs: JsonPath[]
  readonly requirements: Set<string>
}

const addRef = (refs: JsonPath[], ref: unknown): void => {
  if (typeof ref === "string" && ref.startsWith("#")) refs.push(fromPointer(ref))
}

const SCAN_KEYS: PathTree<Scan> = {
  "/$ref": { visit: (node, ctx) => addRef(ctx.state.refs, node.value) },
  "/mapping": {
    visit: (node, ctx) => {
      if (getProp(node.container, "propertyName") === undefined || !isObject(node.value)) return
      for (const value of Object.values(node.value)) addRef(ctx.state.refs, value)
    },
  },
  "/security": {
    visit: (node, ctx) => {
      const list: unknown = node.value
      if (!Array.isArray(list)) return
      for (const item of list)
        if (isObject(item)) for (const name of Object.keys(item)) ctx.state.requirements.add(name)
    },
  },
}

const SCAN: PathTree<Scan> = {
  visit: (node, ctx) => {
    ctx.state.root = node.value
  },
  ...SCAN_KEYS,
  "/**": SCAN_KEYS,
}

const unusedPort = (request: NativeRuleRequest): RuleDefinition =>
  isRedocly(request)
    ? redoclyUnusedPort()
    : defineRule<Scan>({
        id: "no-unused-components",
        severity: "warn",
        families: ["openapi", "asyncapi"],
        paths: { openapi: SCAN, asyncapi: SCAN },
        create: () => ({ root: undefined, refs: [], requirements: new Set() }),
        finalize: (ctx) => {
          const state = ctx.state
          nativeUnused(request, state.root, state, ({ path, ...problem }) => ctx.report({ ...problem, at: path }))
        },
      })

// ---------------------------------------------------------------- component-name-unique

interface UniqueState {
  facts: Facts | undefined
  readonly names: State
}

const NO_WRITTEN = (): undefined => undefined

/** The facts of a run: the document (its root), the entry and its file, written `$ref`s (from `ctx.bundle`). */
const factsOf = (root: unknown, bundle: BundleFacts | undefined): Facts => ({
  root,
  source: bundle?.source ?? null,
  data: bundle === undefined ? root : bundle.data,
  writtenRef: bundle === undefined ? NO_WRITTEN : (path) => bundle.writtenRef(path),
})

/** The `$ref` written where a node the walk reached as written is: only at a `$ref` of its own, in one file. */
const writtenAtNode = (node: NodeView, bundle: BundleFacts | undefined): WrittenReference | undefined => {
  if (bundle === undefined || (!bundle.bundled && getString(node.value, "$ref") === undefined)) return undefined
  return bundle.writtenRef(node.path)
}

const sitePath = (node: NodeView, site: { readonly path: JsonPath } | undefined): JsonPath =>
  site === undefined ? node.path : site.path

const uniquePort = (request: NativeRuleRequest): RuleDefinition =>
  defineRule<UniqueState>({
    id: "component-name-unique",
    severity: "warn",
    families: ["openapi"],
    once: false,
    kinds: {
      "oas:Document": (node, ctx) => {
        const facts = factsOf(node.value, ctx.bundle)
        ctx.state.facts = facts
        register(request, facts, ctx.state.names)
      },
      ...Object.fromEntries(
        COMPONENT_KINDS.map((kind) => [
          kind,
          (node: NodeView, ctx: RuleContext<UniqueState>) => {
            const facts = ctx.state.facts
            /* v8 ignore next -- the document is visited first */
            if (facts === undefined) return
            const site = referencedFrom(node)
            const written = site === undefined ? writtenAtNode(node, ctx.bundle) : facts.writtenRef(site.path)
            if (site === undefined && written === undefined) return
            const siteValue = site === undefined ? node.value : site.value
            const definition = {
              kind: node.kind,
              value: node.value,
              sitePath: sitePath(node, site),
              siteValue,
              written,
            }
            define(request, facts, ctx.state.names, definition)
          },
        ]),
      ),
    },
    create: () => ({ facts: undefined, names: uniqueState() }),
    finalize: (ctx) => notUnique(request, ctx.state.names, (problem) => ctx.report(problem)),
  })

export const COMPONENT_RULES: Readonly<Record<string, NativeRuleImplementation>> = {
  "no-unused-components": implementation("no-unused-components", "no-unused-components", unusedPort, {
    // Redocly's rule checks OpenAPI 3 documents; natively AsyncAPI's components too
    families: (request) => (isRedocly(request) ? ["openapi"] : ["openapi", "asyncapi"]),
  }),
  // each component type: "off" or a severity name (Redocly's `forceSeverity`), absent: on at the rule's severity
  "component-name-unique": implementation("component-name-unique", "component-name-unique", uniquePort, {
    defaults: { schemas: null, parameters: null, responses: null, requestBodies: null, strategy: "default" },
  }),
}
