// `tag-description`, `tags-alphabetical` and `no-duplicated-tag-names` over the Tag objects of OpenAPI and AsyncAPI.
// Chapter 15: tag-description Redocly's scope (every Tag, `scope: all`); tags-alphabetical one result per list at the
// first tag out of order (Spectral's granularity, Redocly's location, `ignoreCase`); no-duplicated-tag-names every tag
// list (`scope: all`), a duplicate within one list. Under the Redocly profile Redocly's tag-wide name set is kept.
// Tree rules: tag-description class L (C with `scope: root`), tags-alphabetical and the native no-duplicated-tag-names
// class C (the document's version and tag list); Redocly's no-duplicated-tag-names (one name set for the document,
// reported after the walk, class X) a collector.

import { getProp, getString, type JsonPath, type NodeView, type RuleContext } from "../../../core/index.ts"
import { rootTagsOf, tagName } from "./tag-lists.ts"
import {
  API,
  BOOLEAN,
  definedAndNonEmptyIn,
  implementation,
  isRedocly,
  nativeRule,
  oneOf,
  ownerOf,
  port,
  REDOCLY_DOCS,
  followLocal,
  resolveOptions,
  rootOf,
  rootState,
  type PortRule,
  type Root,
  type SpecVersion,
  versionOf,
} from "./support.ts"
import { empty, missing, notUnique, quote } from "../messages.ts"
import type { Problem } from "./operations.ts"
import type { NativeRuleRequest } from "./types.ts"

const TAG = ["oas:Tag", "asyncapi:Tag"]

const SCOPE = { scope: oneOf("root", "all") }

const reporter =
  <S>(ctx: RuleContext<S>): TagReport =>
  (problem: Problem) =>
    ctx.report(problem)

// ---------------------------------------------------------------------------------------------------------------
// tag-description
// ---------------------------------------------------------------------------------------------------------------

/** A report of the tag checks. */
export type TagReport = (problem: Problem) => void

/** The native check of a Tag object's description. */
export const describedTag = (value: unknown, report: TagReport): void => {
  const description = getProp(value, "description")
  if (description) return
  const subject = `Tag ${quote(getString(value, "name") ?? "")}`
  const message = description === "" ? empty(subject, "description") : missing(subject, "description")
  report({ message, path: ["description"], onKey: true })
}

/** The `scope` of `tag-description` (checked). */
export const tagScope = (request: NativeRuleRequest): unknown =>
  resolveOptions(request, { scope: "all" }, SCOPE)["scope"]

const descriptionPort = (request: NativeRuleRequest, scope: unknown): PortRule => {
  if (isRedocly(request))
    return port({
      kinds: TAG,
      visit: (node, ctx) => definedAndNonEmptyIn(node.value, "Tag", "description", reporter(ctx)),
    })
  if (scope === "all") return port({ kinds: TAG, visit: (node, ctx) => describedTag(node.value, reporter(ctx)) })
  // a tag of the root list: OpenAPI's and AsyncAPI 2's `tags`, AsyncAPI 3's `info.tags`
  return port({
    kinds: TAG,
    once: false,
    visit: (node, ctx) => {
      const owner = ownerOf(node)
      if (owner !== undefined && (owner.kind.endsWith(":Document") || owner.kind === "asyncapi:Info"))
        describedTag(node.value, reporter(ctx))
    },
  })
}

export const tagDescription = implementation({
  defaults: { scope: "all" },
  pins: { spectral: { scope: "root" }, redocly: { scope: "all" }, vacuum: { scope: "root" } },
  create: (request) => {
    const tree = descriptionPort(request, tagScope(request))
    const documentationUrl = isRedocly(request) ? `${REDOCLY_DOCS}/oas/tag-description` : null
    return nativeRule("tag-description", { families: API, documentationUrl }, tree)
  },
})

// ---------------------------------------------------------------------------------------------------------------
// tags-alphabetical
// ---------------------------------------------------------------------------------------------------------------

export const ROOT_LISTS = ["oas:Document", "asyncapi:Document", "asyncapi:Info"]

/** The index of the first tag whose name sorts after the next one's, or -1. */
const firstUnsorted = (names: readonly (string | undefined)[]): number =>
  names.findIndex((name, i) => {
    const next = names[i + 1]
    return name !== undefined && next !== undefined && name > next
  })

/** The native check of the root tag list an object holds: one result at the first tag out of order. */
export const alphabeticalNative =
  (ignoreCase: boolean) =>
  (list: { tags: unknown[] } | undefined, report: TagReport): void => {
    if (list === undefined) return
    const names = list.tags.map((tag) => tagName(tag, ignoreCase))
    const i = firstUnsorted(names)
    if (i < 0) return
    const [name, next] = [list.tags[i], list.tags[i + 1]].map((tag) => quote(getString(tag, "name")))
    report({
      message: `Tags are not in alphabetical order: ${String(next)} comes before ${String(name)}`,
      path: ["tags", i],
    })
  }

/** Redocly: the document's `tags` only (not AsyncAPI 3's `info.tags`), one result per tag before a smaller one. */
export const alphabeticalRedocly =
  (ignoreCase: boolean) =>
  (kind: string, value: unknown, report: TagReport): void => {
    const tags = kind.endsWith(":Document") ? getProp(value, "tags") : undefined
    if (!Array.isArray(tags)) return
    const names = tags.map((tag: unknown) => tagName(tag, ignoreCase))
    for (let i = 0; i < tags.length - 1; i++) {
      const [name, next] = [names[i], names[i + 1]]
      if (name !== undefined && next !== undefined && name > next)
        report({ message: "The `tags` array should be in alphabetical order.", path: ["tags", i] })
    }
  }

/** The `ignoreCase` option (checked). */
export const ignoreCaseOf = (request: NativeRuleRequest): boolean =>
  resolveOptions(request, { ignoreCase: false }, { ignoreCase: BOOLEAN })["ignoreCase"] === true

const alphabeticalPort = (request: NativeRuleRequest): PortRule => {
  const ignoreCase = ignoreCaseOf(request)
  if (isRedocly(request)) {
    const check = alphabeticalRedocly(ignoreCase)
    return port({ kinds: ROOT_LISTS, visit: (node, ctx) => check(node.kind, node.value, reporter(ctx)) })
  }
  const check = alphabeticalNative(ignoreCase)
  return port<Root>({
    kinds: ROOT_LISTS,
    create: rootState,
    visit: (node, ctx) => check(rootTagsOf(node.kind, versionOf(node), node.value, rootOf(node, ctx)), reporter(ctx)),
  })
}

export const tagsAlphabetical = implementation({
  defaults: { ignoreCase: false },
  create: (request) => {
    const tree = alphabeticalPort(request)
    const documentationUrl = isRedocly(request) ? `${REDOCLY_DOCS}/oas/tags-alphabetical` : null
    return nativeRule("tags-alphabetical", { families: API, documentationUrl }, tree)
  },
})

// ---------------------------------------------------------------------------------------------------------------
// no-duplicated-tag-names
// ---------------------------------------------------------------------------------------------------------------

/** Native: a name repeated within one tag list (every list, or the root list only). */
export const duplicatesInList = (value: unknown, root: unknown, ignoreCase: boolean, report: TagReport): void => {
  const tags = getProp(value, "tags")
  if (!Array.isArray(tags)) return
  const seen = new Set<string>()
  tags.forEach((tag: unknown, i) => {
    const name = tagName(followLocal(root, tag).value, ignoreCase)
    if (name === undefined) return
    if (seen.has(name)) report({ message: notUnique("Tag name", name), path: ["tags", i] })
    seen.add(name)
  })
}

const LISTS = [
  "oas:Document",
  "asyncapi:Document",
  "asyncapi:Info",
  "asyncapi:Server",
  "asyncapi:Channel",
  "asyncapi:Operation",
  "asyncapi:OperationTrait",
  "asyncapi:Message",
  "asyncapi:MessageTrait",
]

const ROOT_OWNERS = new Set(["oas:Document", "asyncapi:Document", "asyncapi:Info"])

/** The native `no-duplicated-tag-names`' kinds and `ignoreCase` (options checked). */
export const duplicatesOptions = (request: NativeRuleRequest): { kinds: readonly string[]; ignoreCase: boolean } => {
  const options = resolveOptions(request, { ignoreCase: false, scope: "all" }, { ignoreCase: BOOLEAN, ...SCOPE })
  return { kinds: options["scope"] === "root" ? [...ROOT_OWNERS] : LISTS, ignoreCase: options["ignoreCase"] === true }
}

const duplicatesNative = (request: NativeRuleRequest): PortRule => {
  const { kinds, ignoreCase } = duplicatesOptions(request)
  return port<Root>({
    kinds,
    create: rootState,
    visit: (node, ctx) => {
      // AsyncAPI 3 has no root tag list: its `info.tags` is the root list
      if (node.kind === "asyncapi:Document" && versionOf(node) === "async3") return
      duplicatesInList(node.value, rootOf(node, ctx), ignoreCase, reporter(ctx))
    },
  })
}

/** Redocly's visiting order of the document's members (its type trees' property order); others after these. */
const REDOCLY_ORDER: Readonly<Record<string, readonly string[]>> = {
  async2: ["info", "servers", "channels", "components", "tags"],
  async3: ["info", "servers", "channels", "operations", "components"],
}

/** Redocly's walk rank of a tag: its document member's place in the visiting order. */
const rank = (version: SpecVersion, path: JsonPath): number => {
  const order = REDOCLY_ORDER[String(version)] ?? []
  const index = order.indexOf(String(path[0]))
  return index < 0 ? order.length : index
}

/** A tag as the collector met it. */
export interface MetTag {
  readonly value: unknown
  readonly path: JsonPath
}

/** Redocly: in its walk order, every later tag of a seen name (each object once) is reported at the tag. */
export const duplicateTags = (
  version: SpecVersion,
  tags: readonly MetTag[],
  ignoreCase: boolean,
  report: (problem: { readonly message: string; readonly path: JsonPath }) => void,
): void => {
  const ordered = tags
    .map((tag, i) => ({ tag, i, rank: rank(version, tag.path) }))
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
  const names = new Set<string>()
  const objects = new Set<unknown>()
  for (const { tag } of ordered) {
    if (objects.has(tag.value)) continue
    objects.add(tag.value)
    const name = tagName(tag.value, ignoreCase)
    if (name !== undefined && names.has(name))
      report({ message: `Duplicate tag name found: '${String(getProp(tag.value, "name"))}'.`, path: tag.path })
    else if (name !== undefined) names.add(name)
  }
}

interface Tags {
  version: SpecVersion | null
  readonly tags: MetTag[]
}

const tagVisit = (node: NodeView, ctx: RuleContext<Tags>): void => {
  const state = ctx.state
  if (state.version === null) state.version = versionOf(node)
  state.tags.push({ value: node.value, path: node.path })
}

/** Redocly: one set of names for the document (a collector of every tag visit), reported in its walk order. */
const duplicatesRedocly = (request: NativeRuleRequest): PortRule => {
  const ignoreCase = ignoreCaseOf(request)
  return port<Tags>({
    once: false,
    kinds: Object.fromEntries(TAG.map((kind) => [kind, tagVisit])),
    create: () => ({ version: null, tags: [] }),
    finalize: (ctx) => {
      const { version, tags } = ctx.state
      if (version === null) return
      duplicateTags(version, tags, ignoreCase, (problem) => ctx.report(problem))
    },
  })
}

export const noDuplicatedTagNames = implementation({
  defaults: { ignoreCase: false, scope: "all" },
  pins: { spectral: { scope: "root" }, redocly: { scope: "all" }, vacuum: { scope: "root" } },
  create: (request) => {
    const tree = isRedocly(request) ? duplicatesRedocly(request) : duplicatesNative(request)
    return nativeRule("no-duplicated-tag-names", { families: API }, tree)
  },
})
