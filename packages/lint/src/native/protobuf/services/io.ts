// The request or response of a visited RPC: which side it is, the message it names, and the RPC and service it
// belongs to.

import { getProp, getString, type NodeView } from "../../../core/index.ts"
import { referencedName } from "../model.ts"

/** One side of an RPC as the service rules read it. */
export interface RpcSide {
  /** `request` or `response`. */
  readonly role: "request" | "response"
  /** The full name of the message type (`pets.v1.Pet`); empty for a side without a type, which the parser never makes. */
  readonly message: string
  /** The RPC's name. */
  readonly rpc: string
  /** The simple name of the service that declares the RPC. */
  readonly service: string
}

/** The side of an RPC a `proto:Request` or `proto:Response` node is. */
export const rpcSide = (node: NodeView): RpcSide => {
  const method = node.parent("proto:Method")
  const service = node.parent("proto:Service")
  return {
    role: node.kind === "proto:Request" ? "request" : "response",
    message: referencedName(getString(getProp(node.value, "schema"), "$ref") ?? ""),
    rpc: String(method?.key),
    service: getString(service?.value, "title") ?? String(service?.key),
  }
}
