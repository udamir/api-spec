// `tag-description` (class L; C with `scope: root`), `tags-alphabetical` and the native `no-duplicated-tag-names`
// (class C: the document's version and tag list) as tree rules, with the v1 checks of `../tags.ts`. Redocly's
// `no-duplicated-tag-names` (one name set for the document, reported in `finalize`, class X) is a collector
// (`./collectors.ts`).

import { redoclyDuplicatedTagNames } from "./collectors.ts"
import { definedAndNonEmptyIn, isRedocly } from "../support.ts"
import { rootTagsOf } from "../tag-lists.ts"
import {
  alphabeticalNative,
  alphabeticalRedocly,
  describedTag,
  duplicatesInList,
  duplicatesOptions,
  ignoreCaseOf,
  ROOT_LISTS,
  tagScope,
  type TagReport,
} from "../tags.ts"
import type { Problem } from "../operations.ts"
import type { RuleContext } from "@aspec/lint-core"
import { ownerOf, port, rootOf, rootState, versionOf, type Port, type Root } from "./support.ts"

const TAG = ["oas:Tag", "asyncapi:Tag"]

const reporter =
  <S>(ctx: RuleContext<S>): TagReport =>
  (problem: Problem) =>
    ctx.report(problem)

export const tagDescription: Port = (request) => {
  if (isRedocly(request))
    return port({
      kinds: TAG,
      visit: (node, ctx) => definedAndNonEmptyIn(node.value, "Tag", "description", reporter(ctx)),
    })
  if (tagScope(request) === "all")
    return port({ kinds: TAG, visit: (node, ctx) => describedTag(node.value, reporter(ctx)) })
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

export const tagsAlphabetical: Port = (request) => {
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

export const noDuplicatedTagNames: Port = (request) => {
  if (isRedocly(request)) return redoclyDuplicatedTagNames(request)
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
