// The buf lint structure and rpc rules as kind visitors of the ProtoAPI tree (stage T6); RPC_REQUEST_RESPONSE_UNIQUE
// is a collector of the linted methods that compares them after the walk.

import { getObject, getProp, getString, isObject, type NodeView, type RuleContext } from "../../../core/index.ts"
import { refName, type ProtoMethod } from "../model.ts"
import { checkRequestResponseUnique, standardNameMessage, streamingMessage, streams } from "../rpc.ts"
import { allowAliasMessage, firstValueMessage, requiredMessage } from "../structure.ts"
import { elementAt, elementPort, FIELD, METHOD } from "./elements.ts"
import { BufState, elementName, emit, objectOf, port, type BufPort } from "./support.ts"

/** The first enum value (the first object of `values`): its name and value. */
const firstValue = (values: unknown): [string, unknown] | undefined => {
  for (const [name, value] of Object.entries(asObject(values))) if (isObject(value)) return [name, value]
  return undefined
}

const asObject = (value: unknown): Readonly<Record<string, unknown>> => (isObject(value) ? value : {})

export const ENUM_FIRST_VALUE_ZERO: BufPort = (ignore) =>
  port({
    kinds: ["proto:Enum"],
    visit(node, ctx: RuleContext<BufState>) {
      const element = elementAt(node, ctx.state)
      if (!element.linted) return
      const first = firstValue(getProp(node.value, "values"))
      if (first === undefined || getProp(first[1], "number") === 0) return
      emit(ctx, ignore, element.file, { message: firstValueMessage(first[0]), path: ["values", first[0], "number"] })
    },
  })

export const ENUM_NO_ALLOW_ALIAS: BufPort = (ignore) =>
  port({
    kinds: ["proto:Enum"],
    visit(node, ctx: RuleContext<BufState>) {
      const element = elementAt(node, ctx.state)
      if (!element.linted || getObject(node.value, "options")?.["allow_alias"] !== true) return
      emit(ctx, ignore, element.file, { message: allowAliasMessage(element.name), path: ["options", "allow_alias"] })
    },
  })

export const FIELD_NOT_REQUIRED = elementPort(FIELD, (node, name) =>
  getProp(node.value, "presence") === "required" ? requiredMessage(name) : undefined,
)

export const RPC_NO_CLIENT_STREAMING = elementPort(METHOD, (node, name) =>
  streams(node.value, "request") ? streamingMessage(name, "request") : undefined,
)

export const RPC_NO_SERVER_STREAMING = elementPort(METHOD, (node, name) =>
  streams(node.value, "response") ? streamingMessage(name, "response") : undefined,
)

/** A method's request or response type: the fully qualified name its `schema.$ref` names ("" when unknown). */
const typeOf = (value: unknown, side: "request" | "response"): string =>
  refName(getString(getObject(getObject(value, side), "schema"), "$ref"))

/** The short name of a method's service. */
const serviceOf = (node: NodeView): string => {
  const service = node.parent()
  return elementName(service?.value, service?.key)
}

const standardName =
  (side: "request" | "response"): BufPort =>
  (ignore) =>
    port({
      kinds: METHOD,
      visit(node, ctx: RuleContext<BufState>) {
        const element = elementAt(node, ctx.state)
        if (!element.linted) return
        const method = { name: element.name, service: serviceOf(node), type: typeOf(node.value, side) }
        const message = standardNameMessage(ctx.state.options, side, method)
        if (message !== undefined) emit(ctx, ignore, element.file, { message, path: [side] })
      },
    })

export const RPC_REQUEST_STANDARD_NAME = standardName("request")
export const RPC_RESPONSE_STANDARD_NAME = standardName("response")

/** The linted methods of a run, in document order. */
class MethodsState extends BufState {
  readonly methods: ProtoMethod[] = []
}

export const RPC_REQUEST_RESPONSE_UNIQUE: BufPort = (ignore) =>
  port({
    kinds: METHOD,
    create: (options) => new MethodsState(options),
    visit(node, ctx: RuleContext<MethodsState>) {
      const element = elementAt(node, ctx.state)
      if (!element.linted) return
      const value = objectOf(node)
      ctx.state.methods.push({
        name: element.name,
        path: node.path,
        value,
        file: element.file,
        service: serviceOf(node),
        request: typeOf(value, "request"),
        response: typeOf(value, "response"),
      })
    },
    finalize(ctx: RuleContext<MethodsState>) {
      checkRequestResponseUnique(ctx.state.methods, ctx.state.options, (method, at, message) =>
        emit(ctx, ignore, method.file, { message, at }),
      )
    },
  })
