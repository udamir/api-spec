// buf lint rpc rules (bufbuild/buf v1.75.0, Apache-2.0): RPC_NO_CLIENT_STREAMING, RPC_NO_SERVER_STREAMING,
// RPC_REQUEST_RESPONSE_UNIQUE (at the rpc), RPC_REQUEST_STANDARD_NAME and RPC_RESPONSE_STANDARD_NAME (at the request
// or response type name).

import { getObject } from "@aspec/lint-core"
import type { RuleFunction } from "@aspec/lint-core"
import { toPascalCase } from "./casing.ts"
import type { ProtoMethod } from "./model.ts"
import { bufFunction, owned, quote, report } from "./rule.ts"
import type { RuleScope } from "./rule.ts"

const EMPTY = "google.protobuf.Empty"

const streams = (method: ProtoMethod, side: "request" | "response"): boolean =>
  getObject(method.value, side)?.["stream"] === true

/** RPC_NO_CLIENT_STREAMING */
export const bufRpcNoClientStreaming = bufFunction("bufRpcNoClientStreaming", (scope) => {
  for (const method of owned(scope, scope.index.methods)) {
    if (streams(method, "request")) report(scope, method.path, `RPC ${quote(method.name)} is client streaming.`)
  }
})

/** RPC_NO_SERVER_STREAMING */
export const bufRpcNoServerStreaming = bufFunction("bufRpcNoServerStreaming", (scope) => {
  for (const method of owned(scope, scope.index.methods)) {
    if (streams(method, "response")) report(scope, method.path, `RPC ${quote(method.name)} is server streaming.`)
  }
})

const reportSameTypes = (scope: RuleScope, methods: readonly ProtoMethod[]): void => {
  const { rpcAllowGoogleProtobufEmptyRequests: requests, rpcAllowGoogleProtobufEmptyResponses: responses } =
    scope.options
  for (const method of methods) {
    if (method.request !== method.response || (method.request === EMPTY && requests && responses)) continue
    report(
      scope,
      method.path,
      `RPC ${quote(method.name)} has the same type ${quote(method.request)} for the request and response.`,
    )
  }
}

/** Request or response type → the methods using it (each method once). */
const methodsByType = (methods: readonly ProtoMethod[]): Map<string, Set<ProtoMethod>> => {
  const out = new Map<string, Set<ProtoMethod>>()
  for (const method of methods) {
    for (const type of [method.request, method.response]) {
      const users = out.get(type)
      if (users === undefined) out.set(type, new Set([method]))
      else users.add(method)
    }
  }
  return out
}

/** google.protobuf.Empty when only one side may share it. */
const reportEmpty = (scope: RuleScope, users: ReadonlySet<ProtoMethod>): void => {
  const { rpcAllowGoogleProtobufEmptyRequests: requests, rpcAllowGoogleProtobufEmptyResponses: responses } =
    scope.options
  if (requests && responses) return
  const side = requests ? "response" : "request"
  const sharing = [...users].filter((method) => method[side] === EMPTY)
  if (sharing.length < 2) return
  for (const method of sharing) report(scope, method.path, `${quote(EMPTY)} is used as the ${side} for multiple RPCs.`)
}

/** RPC_REQUEST_RESPONSE_UNIQUE (options `rpcAllowSameRequestResponse`, `rpcAllowGoogleProtobufEmpty*`) */
export const bufRpcRequestResponseUnique = bufFunction("bufRpcRequestResponseUnique", (scope) => {
  const methods = owned(scope, scope.index.methods)
  const { rpcAllowGoogleProtobufEmptyRequests: requests, rpcAllowGoogleProtobufEmptyResponses: responses } =
    scope.options
  if (!scope.options.rpcAllowSameRequestResponse) reportSameTypes(scope, methods)
  for (const [type, users] of methodsByType(methods)) {
    if (users.size < 2) continue
    if (type === EMPTY && (requests || responses)) {
      reportEmpty(scope, users)
      continue
    }
    for (const method of users)
      report(scope, method.path, `${quote(type)} is used as the request or response type for multiple RPCs.`)
  }
})

const standardName = (functionName: string, side: "request" | "response"): RuleFunction => {
  const suffix = side === "request" ? "Request" : "Response"
  return bufFunction(functionName, (scope) => {
    const allowEmpty =
      side === "request"
        ? scope.options.rpcAllowGoogleProtobufEmptyRequests
        : scope.options.rpcAllowGoogleProtobufEmptyResponses
    for (const method of owned(scope, scope.index.methods)) {
      const type = method[side]
      if (allowEmpty && type === EMPTY) continue
      const name = type.slice(type.lastIndexOf(".") + 1)
      const expected = `${toPascalCase(method.name)}${suffix}`
      const withService = `${toPascalCase(method.service)}${expected}`
      if (name !== expected && name !== withService)
        report(
          scope,
          [...method.path, side],
          `RPC ${side} type ${quote(name)} should be named ${quote(expected)} or ${quote(withService)}.`,
        )
    }
  })
}

/** RPC_REQUEST_STANDARD_NAME (option `rpcAllowGoogleProtobufEmptyRequests`) */
export const bufRpcRequestStandardName = standardName("bufRpcRequestStandardName", "request")

/** RPC_RESPONSE_STANDARD_NAME (option `rpcAllowGoogleProtobufEmptyResponses`) */
export const bufRpcResponseStandardName = standardName("bufRpcResponseStandardName", "response")
