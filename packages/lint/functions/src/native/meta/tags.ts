// `tag-description`, `tags-alphabetical` and `no-duplicated-tag-names` over the Tag objects of OpenAPI and AsyncAPI.
// Chapter 15: tag-description Redocly's scope (every Tag, `scope: all`); tags-alphabetical one result per list at the
// first tag out of order (Spectral's granularity, Redocly's location, `ignoreCase`); no-duplicated-tag-names every tag
// list (`scope: all`), a duplicate within one list. Under the Redocly profile Redocly's tag-wide name set is kept.

import { getProp, getString, type ModelNode, type NativeRuleContext } from "@aspec/lint-core"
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
  resolveLocal,
  resolveOptions,
  type SpecVersion,
  versionOf,
} from "./support.ts"
import { empty, missing, notUnique, quote } from "../messages.ts"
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

const describedTag = (node: ModelNode, context: NativeRuleContext): void => {
  const description = getProp(node.value, "description")
  if (description) return
  const subject = `Tag ${quote(getString(node.value, "name") ?? "")}`
  const message = description === "" ? empty(subject, "description") : missing(subject, "description")
  context.report({ message, path: ["description"], onKey: true })
}

export const tagDescription = implementation({
  defaults: { scope: "all" },
  pins: { spectral: { scope: "root" }, redocly: { scope: "all" }, vacuum: { scope: "root" } },
  create: (request) => {
    const { scope } = resolveOptions(request, { scope: "all" }, SCOPE)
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
        if (scope === "all" || isRootTag(node)) describedTag(node, context)
      },
    })
  },
})

// ---------------------------------------------------------------------------------------------------------------
// tags-alphabetical
// ---------------------------------------------------------------------------------------------------------------

const ROOT_LISTS = ["oas:Document", "asyncapi:Document", "asyncapi:Info"]

/** The index of the first tag whose name sorts after the next one's, or -1. */
const firstUnsorted = (names: readonly (string | undefined)[]): number =>
  names.findIndex((name, i) => {
    const next = names[i + 1]
    return name !== undefined && next !== undefined && name > next
  })

const alphabeticalNative = (ignoreCase: boolean) => (node: ModelNode, context: NativeRuleContext) => {
  const list = rootTags(node, context)
  if (list === undefined) return
  const names = list.tags.map((tag) => tagName(tag, ignoreCase))
  const i = firstUnsorted(names)
  if (i < 0) return
  const [name, next] = [list.tags[i], list.tags[i + 1]].map((tag) => quote(getString(tag, "name")))
  context.report({
    message: `Tags are not in alphabetical order: ${String(next)} comes before ${String(name)}`,
    path: ["tags", i],
  })
}

/** Redocly: the document's `tags` only (not AsyncAPI 3's `info.tags`), one result per tag before a smaller one. */
const alphabeticalRedocly = (ignoreCase: boolean) => (node: ModelNode, context: NativeRuleContext) => {
  const tags = node.kind.endsWith(":Document") ? getProp(node.value, "tags") : undefined
  if (!Array.isArray(tags)) return
  const names = tags.map((tag: unknown) => tagName(tag, ignoreCase))
  for (let i = 0; i < tags.length - 1; i++) {
    const [name, next] = [names[i], names[i + 1]]
    if (name !== undefined && next !== undefined && name > next)
      context.report({ message: "The `tags` array should be in alphabetical order.", path: ["tags", i] })
  }
}

export const tagsAlphabetical = implementation({
  defaults: { ignoreCase: false },
  create: (request) => {
    const { ignoreCase } = resolveOptions(request, { ignoreCase: false }, { ignoreCase: BOOLEAN })
    const redocly = isRedocly(request)
    return nativeRule("tags-alphabetical", {
      on: ROOT_LISTS,
      families: API,
      documentationUrl: redocly ? `${REDOCLY_DOCS}/oas/tags-alphabetical` : null,
      check: (redocly ? alphabeticalRedocly : alphabeticalNative)(ignoreCase === true),
    })
  },
})

// ---------------------------------------------------------------------------------------------------------------
// no-duplicated-tag-names
// ---------------------------------------------------------------------------------------------------------------

/** Native: a name repeated within one tag list (every list, or the root list only). */
const duplicatesInList = (node: ModelNode, context: NativeRuleContext, options: { ignoreCase: boolean }): void => {
  const tags = getProp(node.value, "tags")
  if (!Array.isArray(tags)) return
  const seen = new Set<string>()
  tags.forEach((tag: unknown, i) => {
    const name = tagName(resolveLocal(context, tag), options.ignoreCase)
    if (name === undefined) return
    if (seen.has(name)) context.report({ message: notUnique("Tag name", name), path: ["tags", i] })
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

const duplicatesNative = (request: NativeRuleRequest) => {
  const options = resolveOptions(request, { ignoreCase: false, scope: "all" }, { ignoreCase: BOOLEAN, ...SCOPE })
  const ignoreCase = options["ignoreCase"] === true
  return nativeRule("no-duplicated-tag-names", {
    on: options["scope"] === "root" ? [...ROOT_OWNERS] : LISTS,
    families: API,
    check: (node, context) => {
      // AsyncAPI 3 has no root tag list: its `info.tags` is the root list
      if (node.kind === "asyncapi:Document" && versionOf(node) === "async3") return
      duplicatesInList(node, context, { ignoreCase })
    },
  })
}

/** Redocly's visiting order of the document's members (its type trees' property order); others after these. */
const REDOCLY_ORDER: Readonly<Record<string, readonly string[]>> = {
  async2: ["info", "servers", "channels", "components", "tags"],
  async3: ["info", "servers", "channels", "operations", "components"],
}

const rank = (version: SpecVersion, node: ModelNode): number => {
  const order = REDOCLY_ORDER[String(version)] ?? []
  const index = order.indexOf(String(node.path[0]))
  return index < 0 ? order.length : index
}

interface DuplicateState {
  readonly tags: ModelNode[]
}

/** Redocly: one set of names for the whole document; every later tag of a seen name is reported at the tag. */
const duplicatesRedocly = (request: NativeRuleRequest) => {
  const ignoreCase = resolveOptions(request, { ignoreCase: false }, { ignoreCase: BOOLEAN })["ignoreCase"] === true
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
      const version = versionOf(first)
      const ordered = state.tags
        .map((node, i) => ({ node, i, rank: rank(version, node) }))
        .sort((a, b) => a.rank - b.rank || a.i - b.i)
      const names = new Set<string>()
      const objects = new Set<unknown>()
      for (const { node } of ordered) {
        if (objects.has(node.value)) continue
        objects.add(node.value)
        const name = tagName(node.value, ignoreCase)
        if (name !== undefined && names.has(name))
          context.report({ message: `Duplicate tag name found: '${String(getProp(node.value, "name"))}'.`, at: node })
        else if (name !== undefined) names.add(name)
      }
    },
  })
}

export const noDuplicatedTagNames = implementation({
  defaults: { ignoreCase: false, scope: "all" },
  pins: { spectral: { scope: "root" }, redocly: { scope: "all" }, vacuum: { scope: "root" } },
  create: (request) => (isRedocly(request) ? duplicatesRedocly(request) : duplicatesNative(request)),
})
