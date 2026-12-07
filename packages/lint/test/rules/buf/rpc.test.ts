import { describe, expect, it } from "vite-plus/test"
import { lines, lint, method, protoDoc } from "../proto/helpers.ts"
import {
  bufRpcNoClientStreaming,
  bufRpcNoServerStreaming,
  bufRpcRequestResponseUnique,
  bufRpcRequestStandardName,
  bufRpcResponseStandardName,
} from "../../../src/rules/buf/rpc.ts"

const EMPTY = "google.protobuf.Empty"

const service = (methods: Record<string, object>): ReturnType<typeof protoDoc> =>
  protoDoc({
    files: { "a.proto": {} },
    services: { "a.FooService": { title: "FooService", file: "a.proto", methods } },
  })

describe("streaming rules", () => {
  const doc = service({
    Up: method("a.UpRequest", "a.UpResponse", {
      request: { schema: { $ref: "#/components/messages/a.UpRequest" }, stream: true },
    }),
    Down: method("a.DownRequest", "a.DownResponse", {
      response: { schema: { $ref: "#/components/messages/a.DownResponse" }, stream: true },
    }),
  })

  it("RPC_NO_CLIENT_STREAMING and RPC_NO_SERVER_STREAMING", () => {
    expect(lines(lint(bufRpcNoClientStreaming, doc))).toEqual([
      'services/a.FooService/methods/Up → RPC "Up" is client streaming.',
    ])
    expect(lines(lint(bufRpcNoServerStreaming, doc))).toEqual([
      'services/a.FooService/methods/Down → RPC "Down" is server streaming.',
    ])
  })
})

const at = (name: string): string => `services/a.FooService/methods/${name}`
const shared = (type: string): string => `"${type}" is used as the request or response type for multiple RPCs.`

describe("RPC_REQUEST_RESPONSE_UNIQUE", () => {
  const doc = service({
    Same: method("a.Same", "a.Same"),
    One: method("a.Shared", "a.OneResponse"),
    Two: method("a.TwoRequest", "a.Shared"),
    EmptyIn: method(EMPTY, "a.EmptyInResponse"),
    EmptyIn2: method(EMPTY, "a.EmptyIn2Response"),
    EmptyOut: method("a.EmptyOutRequest", EMPTY),
    EmptyBoth: method(EMPTY, EMPTY),
  })
  const run = (options: object): string[] => lines(lint(bufRpcRequestResponseUnique, doc, options))

  it("reports shared types and the same type on both sides", () => {
    expect(run({})).toEqual([
      `${at("Same")} → RPC "Same" has the same type "a.Same" for the request and response.`,
      `${at("EmptyBoth")} → RPC "EmptyBoth" has the same type "${EMPTY}" for the request and response.`,
      `${at("One")} → ${shared("a.Shared")}`,
      `${at("Two")} → ${shared("a.Shared")}`,
      `${at("EmptyIn")} → ${shared(EMPTY)}`,
      `${at("EmptyIn2")} → ${shared(EMPTY)}`,
      `${at("EmptyOut")} → ${shared(EMPTY)}`,
      `${at("EmptyBoth")} → ${shared(EMPTY)}`,
    ])
  })

  it("allows the same type, and google.protobuf.Empty on one side or both", () => {
    expect(run({ rpcAllowSameRequestResponse: true, rpcAllowGoogleProtobufEmptyRequests: true })).toEqual([
      `${at("One")} → ${shared("a.Shared")}`,
      `${at("Two")} → ${shared("a.Shared")}`,
      `${at("EmptyOut")} → "${EMPTY}" is used as the response for multiple RPCs.`,
      `${at("EmptyBoth")} → "${EMPTY}" is used as the response for multiple RPCs.`,
    ])
    expect(run({ rpcAllowGoogleProtobufEmptyResponses: true })).toContain(
      `${at("EmptyIn")} → "${EMPTY}" is used as the request for multiple RPCs.`,
    )
    expect(
      run({ rpcAllowGoogleProtobufEmptyRequests: true, rpcAllowGoogleProtobufEmptyResponses: true }).filter((line) =>
        line.includes(EMPTY),
      ),
    ).toEqual([])
  })

  it("needs two RPCs sharing google.protobuf.Empty on the checked side", () => {
    const single = service({ A: method(EMPTY, "a.AResponse"), B: method("a.BRequest", EMPTY) })
    expect(lint(bufRpcRequestResponseUnique, single, { rpcAllowGoogleProtobufEmptyRequests: true })).toEqual([])
  })
})

describe("RPC_REQUEST_STANDARD_NAME and RPC_RESPONSE_STANDARD_NAME", () => {
  const doc = service({
    GetFoo: method("a.GetFooRequest", "a.FooServiceGetFooResponse"),
    list_foos: method("a.Foo", EMPTY),
  })

  it("accepts <Rpc>Request and <Service><Rpc>Request", () => {
    expect(lines(lint(bufRpcRequestStandardName, doc))).toEqual([
      'services/a.FooService/methods/list_foos/request → RPC request type "Foo" should be named "ListFoosRequest" or "FooServiceListFoosRequest".',
    ])
    expect(lines(lint(bufRpcResponseStandardName, doc))).toEqual([
      'services/a.FooService/methods/list_foos/response → RPC response type "Empty" should be named "ListFoosResponse" or "FooServiceListFoosResponse".',
    ])
  })

  it("allows google.protobuf.Empty when configured", () => {
    expect(lint(bufRpcResponseStandardName, doc, { rpcAllowGoogleProtobufEmptyResponses: true })).toEqual([])
    const empty = service({ Get: method(EMPTY, "a.GetResponse") })
    expect(lint(bufRpcRequestStandardName, empty, { rpcAllowGoogleProtobufEmptyRequests: true })).toEqual([])
  })
})
