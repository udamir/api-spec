import { describe, expect, it } from "vite-plus/test"
import type { NodeView, ParentView } from "../../../../src/core/index.ts"
import { rpcSide } from "../../../../src/native/protobuf/services/io.ts"

const parentView = (kind: string, key: string, value: unknown): ParentView => ({
  value,
  key,
  kind,
  labels: [],
  path: [],
  reference: false,
  parent: () => undefined,
})

describe("rpcSide", () => {
  it("reads the side, the message, the RPC and the service", () => {
    const node = {
      kind: "proto:Request",
      value: { schema: { $ref: "#/components/messages/pets.v1.GetPetRequest" } },
      parent: (kind: string) =>
        kind === "proto:Method"
          ? parentView(kind, "GetPet", {})
          : parentView(kind, "pets.v1.PetService", { title: "PetService" }),
    } as unknown as NodeView
    expect(rpcSide(node)).toEqual({
      role: "request",
      message: "pets.v1.GetPetRequest",
      rpc: "GetPet",
      service: "PetService",
    })
  })

  it("has no message for a side without a type, and names a service without title by its key", () => {
    const node = {
      kind: "proto:Response",
      value: {},
      parent: (kind: string) => parentView(kind, kind === "proto:Method" ? "GetPet" : "pets.v1.PetService", {}),
    } as unknown as NodeView
    expect(rpcSide(node)).toEqual({ role: "response", message: "", rpc: "GetPet", service: "pets.v1.PetService" })
  })

  it("reads a side outside any RPC or service", () => {
    const node = { kind: "proto:Request", value: {}, parent: () => undefined } as unknown as NodeView
    expect(rpcSide(node)).toEqual({ role: "request", message: "", rpc: "undefined", service: "undefined" })
  })
})
