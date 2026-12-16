// `step-operation-resolvable`: a step's operation exists in its source description. "If multiple (non `arazzo` type)
// `sourceDescriptions` are defined, then the `operationId` MUST be specified using a Runtime Expression"
// (`$sourceDescriptions.<name>.<operationId>`), and the operation is "existing within one of the
// `sourceDescriptions`"; an `operationPath` (`{$sourceDescriptions.<name>.url}#<JSON pointer>`) points at an operation
// of the named source (Step Object). Sources are read as the linter loaded them (`ctx.sourceDocument`): a source that
// is remote, missing or not an OpenAPI description leaves its steps unchecked.

import {
  fromPointer,
  getPath,
  getString,
  isPlainObject,
  type JsonObject,
  type NodeView,
  type RuleContext,
} from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { notDefined, quote } from "../../catalog/messages.ts"
import { groupOf, objectItems, rootOf, sourcesByName } from "../support.ts"
import { isOpenApi, operationIds } from "./operations.ts"

type Ctx = RuleContext<undefined>

const PATH = /^\{\$sourceDescriptions\.([^.}]+)\.url\}#(.*)$/su

/** The loaded OpenAPI description of a source description. */
const loaded = (ctx: Ctx, source: JsonObject): JsonObject | undefined => {
  const url = getString(source, "url")
  const document = url === undefined ? undefined : ctx.sourceDocument(url)
  return isOpenApi(document) ? document : undefined
}

/** The source description an `operationId` is looked up in, or the problem of naming it. */
const sourceOfOperation = (root: unknown, operationId: string): { name: string; id: string } | string | undefined => {
  if (operationId.startsWith("$sourceDescriptions.")) {
    const rest = operationId.slice("$sourceDescriptions.".length)
    const dot = rest.indexOf(".")
    return dot < 0 ? undefined : { name: rest.slice(0, dot), id: rest.slice(dot + 1) }
  }
  const candidates = objectItems(root, "sourceDescriptions").filter((source) => source["type"] !== "arazzo")
  if (candidates.length > 1)
    return `Operation ${quote(operationId)} does not name its source description, which several source descriptions need`
  const name = getString(candidates[0], "name")
  return name === undefined ? undefined : { name, id: operationId }
}

const checkOperationId = (ctx: Ctx, root: unknown, operationId: string): void => {
  const found = sourceOfOperation(root, operationId)
  if (found === undefined) return
  if (typeof found === "string") {
    ctx.report({ path: ["operationId"], message: found })
    return
  }
  const source = sourcesByName(root).get(found.name)
  if (source === undefined) {
    ctx.report({ path: ["operationId"], message: notDefined("Source description", found.name) })
    return
  }
  const document = loaded(ctx, source)
  if (document !== undefined && !operationIds(document).has(found.id))
    ctx.report({
      path: ["operationId"],
      message: `Operation ${quote(found.id)} is not in source description ${quote(found.name)}`,
    })
}

const checkOperationPath = (ctx: Ctx, root: unknown, operationPath: string): void => {
  const match = PATH.exec(operationPath)
  if (match === null) return
  const name = groupOf(match, 1)
  const source = sourcesByName(root).get(name)
  if (source === undefined) {
    ctx.report({ path: ["operationPath"], message: notDefined("Source description", name) })
    return
  }
  const document = loaded(ctx, source)
  if (document !== undefined && !isPlainObject(getPath(document, fromPointer(`#${groupOf(match, 2)}`))))
    ctx.report({
      path: ["operationPath"],
      message: `Operation path ${quote(operationPath)} does not resolve in source description ${quote(name)}`,
    })
}

const visit = (node: NodeView, ctx: Ctx): void => {
  const root = rootOf(node)
  const operationId = getString(node.value, "operationId")
  if (operationId !== undefined) checkOperationId(ctx, root, operationId)
  const operationPath = getString(node.value, "operationPath")
  if (operationPath !== undefined) checkOperationPath(ctx, root, operationPath)
}

export const stepOperationResolvable = defineNativeRule({
  id: "step-operation-resolvable",
  category: "refs",
  families: ["arazzo"],
  recommended: true,
  summary: "The operation of every step exists in its source description",
  rule: { kinds: ["arazzo:Step"], visit },
  examples: [
    {
      kind: "invalid",
      document:
        "arazzo: 1.0.1\ninfo: { title: Pets, version: '1' }\nsourceDescriptions: [{ name: pets, url: pets.yaml }, { name: stores, url: stores.yaml }]\nworkflows: [{ workflowId: buy, steps: [{ stepId: a, operationId: findPet }] }]\n",
      messages: ['Operation "findPet" does not name its source description, which several source descriptions need'],
    },
    {
      kind: "valid",
      document:
        "arazzo: 1.0.1\ninfo: { title: Pets, version: '1' }\nsourceDescriptions: [{ name: pets, url: pets.yaml }, { name: stores, url: stores.yaml }]\nworkflows: [{ workflowId: buy, steps: [{ stepId: a, operationId: $sourceDescriptions.pets.findPet }] }]\n",
    },
  ],
})
