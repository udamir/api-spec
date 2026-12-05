// `tag-description`, `tags-alphabetical` and `no-duplicated-tag-names` over the Tag objects of OpenAPI and AsyncAPI.
// Chapter 15: tag-description Redocly's scope (every Tag, `scope: all`); tags-alphabetical one result per list at the
// first tag out of order (Spectral's granularity, Redocly's location, `ignoreCase`); no-duplicated-tag-names every tag
// list (`scope: all`), a duplicate within one list. Under the Redocly profile Redocly's tag-wide name set is kept.

import { getProp, getString, type JsonPath, type ModelNode, type NativeRuleContext } from "@aspec/lint-core"
import { ownerOf, rootTags, tagName } from "./tag-lists.ts"
import {
  API,
  BOOLEAN,
  definedAndNonEmpty,
  implementation,
  isRedocly,
  nativeRule,
  oneOf,
  REDOCLY_DOCS,
  followLocal,
  resolveOptions,
  type SpecVersion,
  versionOf,
} from "./support.ts"
import { empty, missing, notUnique, quote } from "../messages.ts"
import type { Problem } from "./operations.ts"
import type { NativeRuleRequest } from "./types.ts"

const TAG = ["oas:Tag", "asyncapi:Tag"]

const SCOPE = { scope: oneOf("root", "all") }

/** A tag of the root list: OpenAPI's and AsyncAPI 2's `tags`, AsyncAPI 3's `info.tags`. */
const isRootTag = (node: ModelNode): boolean => {
  const owner = ownerOf(node)
  return owner !== undefined && (owner.kind.endsWith(":Document") || owner.kind === "asyncapi:Info")
}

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

export const tagDescription = implementation({
  defaults: { scope: "all" },
  pins: { spectral: { scope: "root" }, redocly: { scope: "all" }, vacuum: { scope: "root" } },
  create: (request) => {
    const scope = tagScope(request)
    if (isRedocly(request))
      return nativeRule("tag-description", {
        on: TAG,
        families: API,
        documentationUrl: `${REDOCLY_DOCS}/oas/tag-description`,
        check: (node, context) => definedAndNonEmpty(context, node, "Tag", "description"),
      })
    return nativeRule("tag-description", {
      on: TAG,
      families: API,
      check: (node, context) => {
        if (scope === "all" || isRootTag(node)) describedTag(node.value, (problem) => context.report(problem))
      },
    })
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

const alphabeticalCheck = (redocly: boolean, ignoreCase: boolean) => {
  const native = alphabeticalNative(ignoreCase)
  const vendor = alphabeticalRedocly(ignoreCase)
  return (node: ModelNode, context: NativeRuleContext): void => {
    const report = (problem: Problem): void => context.report(problem)
    if (redocly) vendor(node.kind, node.value, report)
    else native(rootTags(node, context), report)
  }
}

export const tagsAlphabetical = implementation({
  defaults: { ignoreCase: false },
  create: (request) => {
    const ignoreCase = ignoreCaseOf(request)
    const redocly = isRedocly(request)
    return nativeRule("tags-alphabetical", {
      on: ROOT_LISTS,
      families: API,
      documentationUrl: redocly ? `${REDOCLY_DOCS}/oas/tags-alphabetical` : null,
      check: alphabeticalCheck(redocly, ignoreCase),
    })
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

const duplicatesNative = (request: NativeRuleRequest) => {
  const { kinds, ignoreCase } = duplicatesOptions(request)
  return nativeRule("no-duplicated-tag-names", {
    on: kinds,
    families: API,
    check: (node, context) => {
      // AsyncAPI 3 has no root tag list: its `info.tags` is the root list
      if (node.kind === "asyncapi:Document" && versionOf(node) === "async3") return
      duplicatesInList(node.value, context.root, ignoreCase, (problem) => context.report(problem))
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

/** The kinds of tags. */
export const TAG_KINDS: readonly string[] = TAG

interface DuplicateState {
  readonly tags: ModelNode[]
}

/** Redocly: one set of names for the whole document; every later tag of a seen name is reported at the tag. */
const duplicatesRedocly = (request: NativeRuleRequest) => {
  const ignoreCase = ignoreCaseOf(request)
  return nativeRule<DuplicateState>("no-duplicated-tag-names", {
    on: TAG,
    families: API,
    create: () => ({ tags: [] }),
    check: (node, _context, state) => {
      state.tags.push(node)
    },
    finalize: (state, context) => {
      const first = state.tags[0]
      if (first === undefined) return
      duplicateTags(versionOf(first), state.tags, ignoreCase, (problem) => context.report(problem))
    },
  })
}

export const noDuplicatedTagNames = implementation({
  defaults: { ignoreCase: false, scope: "all" },
  pins: { spectral: { scope: "root" }, redocly: { scope: "all" }, vacuum: { scope: "root" } },
  create: (request) => (isRedocly(request) ? duplicatesRedocly(request) : duplicatesNative(request)),
})
