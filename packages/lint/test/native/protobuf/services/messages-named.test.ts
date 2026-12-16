import { describe, expect, it } from "vite-plus/test"
import { rpcMessagesNamedAfterRpc } from "../../../../src/native/protobuf/services/messages-named.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { HEADER, PETS } from "../support.ts"

describe("rpc-messages-named-after-rpc", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(rpcMessagesNamedAfterRpc)
  })

  it("reports each side at its place, a type of another package by its simple name", async () => {
    const text = `${HEADER}import "google/protobuf/empty.proto";\n\nmessage DeletePetRequest {}\n\nservice PetService {\n  rpc DeletePet(DeletePetRequest) returns (google.protobuf.Empty);\n}\n`
    expect(await lintWith(rpcMessagesNamedAfterRpc, text, PETS)).toEqual([
      {
        code: "rpc-messages-named-after-rpc",
        message: 'Response message of RPC "DeletePet" is "Empty" instead of "DeletePetResponse"',
        path: "services.pets.v1.PetService.methods.DeletePet.response",
        severity: 1,
      },
    ])
  })

  it("accepts nested request and response messages named after the RPC", async () => {
    const text = `${HEADER}message Pets {\n  message ListRequest {}\n  message ListResponse {}\n}\n\nservice PetService {\n  rpc List(Pets.ListRequest) returns (stream Pets.ListResponse);\n}\n`
    expect(await lintWith(rpcMessagesNamedAfterRpc, text, PETS)).toEqual([])
  })
})
