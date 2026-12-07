// buf lint rpc rules (bufbuild/buf v1.75.0, Apache-2.0): RPC_NO_CLIENT_STREAMING, RPC_NO_SERVER_STREAMING,
// RPC_REQUEST_RESPONSE_UNIQUE (at the rpc), RPC_REQUEST_STANDARD_NAME and RPC_RESPONSE_STANDARD_NAME (at the request
// or response type name).

import { getObject } from "@api-spec/lint-core"
import type { JsonPath, RuleFunction } from "@api-spec/lint-core"
import { toPascalCase } from "./casing.ts"
import type { ProtoMethod } from "./model.ts"
import { bufFunction, owned, quote, report } from "./rule.ts"
import type { ResolvedOptions } from "./rule.ts"

const EMPTY = "google.protobuf.Empty"

/** True when a method's request or response streams. */
export const streams = (value: unknown, side: "request" | "response"): boolean =>
  getObject(value, side)?.["stream"] === true

/** RPC_NO_CLIENT_STREAMING and RPC_NO_SERVER_STREAMING's message. */
export const streamingMessage = (name: string, side: "request" | "response"): string =>
  `RPC ${quote(name)} is ${side === "request" ? "client" : "server"} streaming.`

/** RPC_NO_CLIENT_STREAMING */
export const bufRpcNoClientStreaming = bufFunction("bufRpcNoClientStreaming", (scope) => {
  for (const method of owned(scope, scope.index.methods)) {
    if (streams(method.value, "request")) report(scope, method.path, streamingMessage(method.name, "request"))
  }
})

/** RPC_NO_SERVER_STREAMING */
export const bufRpcNoServerStreaming = bufFunction("bufRpcNoServerStreaming", (scope) => {
  for (const method of owned(scope, scope.index.methods)) {
    if (streams(method.value, "response")) report(scope, method.path, streamingMessage(method.name, "response"))
  }
})

/** Where a method's results go: its path, and its declaring file (for `ignore`). */
export type MethodReport = (method: ProtoMethod, path: JsonPath, message: string) => void

interface UniqueScope {
  readonly options: ResolvedOptions
  readonly emit: MethodReport
}

const reportSameTypes = (scope: UniqueScope, methods: readonly ProtoMethod[]): void => {
  const { rpcAllowGoogleProtobufEmptyRequests: requests, rpcAllowGoogleProtobufEmptyResponses: responses } =
    scope.options
  for (const method of methods) {
    if (method.request !== method.response || (method.request === EMPTY && requests && responses)) continue
    scope.emit(
      method,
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
const reportEmpty = (scope: UniqueScope, users: ReadonlySet<ProtoMethod>): void => {
  const { rpcAllowGoogleProtobufEmptyRequests: requests, rpcAllowGoogleProtobufEmptyResponses: responses } =
    scope.options
  if (requests && responses) return
  const side = requests ? "response" : "request"
  const sharing = [...users].filter((method) => method[side] === EMPTY)
  if (sharing.length < 2) return
  for (const method of sharing)
    scope.emit(method, method.path, `${quote(EMPTY)} is used as the ${side} for multiple RPCs.`)
}

/** RPC_REQUEST_RESPONSE_UNIQUE's check over the linted methods, in document order. */
export const checkRequestResponseUnique = (
  methods: readonly ProtoMethod[],
  options: ResolvedOptions,
  emit: MethodReport,
): void => {
  const scope: UniqueScope = { options, emit }
  const { rpcAllowGoogleProtobufEmptyRequests: requests, rpcAllowGoogleProtobufEmptyResponses: responses } = options
  if (!options.rpcAllowSameRequestResponse) reportSameTypes(scope, methods)
  for (const [type, users] of methodsByType(methods)) {
    if (users.size < 2) continue
    if (type === EMPTY && (requests || responses)) {
      reportEmpty(scope, users)
      continue
    }
    for (const method of users)
      emit(method, method.path, `${quote(type)} is used as the request or response type for multiple RPCs.`)
  }
}

/** RPC_REQUEST_RESPONSE_UNIQUE (options `rpcAllowSameRequestResponse`, `rpcAllowGoogleProtobufEmpty*`) */
export const bufRpcRequestResponseUnique = bufFunction("bufRpcRequestResponseUnique", (scope) => {
  checkRequestResponseUnique(owned(scope, scope.index.methods), scope.options, (_method, path, message) =>
    report(scope, path, message),
  )
})

/** RPC_REQUEST_STANDARD_NAME and RPC_RESPONSE_STANDARD_NAME's check of a method; undefined when it passes. */
export const standardNameMessage = (
  options: ResolvedOptions,
  side: "request" | "response",
  method: { readonly name: string; readonly service: string; readonly type: string },
): string | undefined => {
  const allowEmpty =
    side === "request" ? options.rpcAllowGoogleProtobufEmptyRequests : options.rpcAllowGoogleProtobufEmptyResponses
  const type = method.type
  if (allowEmpty && type === EMPTY) return undefined
  const name = type.slice(type.lastIndexOf(".") + 1)
  const expected = `${toPascalCase(method.name)}${side === "request" ? "Request" : "Response"}`
  const withService = `${toPascalCase(method.service)}${expected}`
  if (name === expected || name === withService) return undefined
  return `RPC ${side} type ${quote(name)} should be named ${quote(expected)} or ${quote(withService)}.`
}

const standardName = (functionName: string, side: "request" | "response"): RuleFunction =>
  bufFunction(functionName, (scope) => {
    for (const method of owned(scope, scope.index.methods)) {
      const message = standardNameMessage(scope.options, side, { ...method, type: method[side] })
      if (message !== undefined) report(scope, [...method.path, side], message)
    }
  })

/** RPC_REQUEST_STANDARD_NAME (option `rpcAllowGoogleProtobufEmptyRequests`) */
export const bufRpcRequestStandardName = standardName("bufRpcRequestStandardName", "request")

/** RPC_RESPONSE_STANDARD_NAME (option `rpcAllowGoogleProtobufEmptyResponses`) */
export const bufRpcResponseStandardName = standardName("bufRpcResponseStandardName", "response")
