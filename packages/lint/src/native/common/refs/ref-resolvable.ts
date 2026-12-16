// `ref-resolvable`: every `$ref` names a value that exists (OpenAPI Reference Object `$ref`: "The reference
// identifier"; JSON Reference: the pointer must resolve; the same for AsyncAPI). The bundle lists the references it
// could not resolve, in the file each is written in; without bundle facts, local references (`#/…`) of the walked
// document are checked against it.

import { getPath, type RuleContext } from "../../../core/index.ts"
import type { UnresolvedReference } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { unresolved } from "../../catalog/messages.ts"
import { referenceSites } from "../../shared/references/index.ts"

interface State {
  root: unknown
}

/** The local references of the document whose target does not exist, as unresolved references without a file. */
export const unresolvedLocal = (root: unknown): UnresolvedReference[] =>
  referenceSites(root).flatMap(({ path, ref, target }) =>
    target !== undefined && getPath(root, target) === undefined ? [{ source: null, path, ref, message: ref }] : [],
  )

const finalize = (ctx: RuleContext<State>): void => {
  for (const site of ctx.bundle?.unresolved() ?? unresolvedLocal(ctx.state.root)) {
    const path = [...site.path, "$ref"]
    const message = unresolved(site.ref)
    if (site.source === null) ctx.report({ message, at: path })
    else ctx.report({ message, location: { source: site.source, path } })
  }
}

export const refResolvable = defineNativeRule<State>({
  id: "ref-resolvable",
  category: "refs",
  families: ["openapi", "asyncapi"],
  recommended: true,
  summary: "Every reference names a value that exists",
  reportsUnresolvedReferences: true,
  rule: {
    create: () => ({ root: undefined }),
    kinds: {
      Api(node, ctx) {
        ctx.state.root = node.value
      },
    },
    finalize,
  },
  examples: [
    {
      kind: "invalid",
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths: {}\ncomponents:\n  schemas:\n    Pet: { $ref: '#/components/schemas/Animal' }\n",
      messages: ['Reference "#/components/schemas/Animal" does not resolve'],
    },
    {
      kind: "valid",
      document:
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths: {}\ncomponents:\n  schemas:\n    Pet: { $ref: '#/components/schemas/Animal' }\n    Animal: { type: object }\n",
    },
  ],
})
