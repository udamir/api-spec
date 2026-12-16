import { describe, expect, it } from "vite-plus/test"
import { rpcMessagesUnique } from "../../../../src/native/protobuf/services/messages-unique.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { HEADER, lintModule, PETS } from "../support.ts"

const service = (name: string, rpc: string): string =>
  `${HEADER}import "google/protobuf/empty.proto";\n\nmessage ${rpc}Request {}\n\nservice ${name} {\n  rpc ${rpc}(${rpc}Request) returns (google.protobuf.Empty);\n}\n`

describe("rpc-messages-unique", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(rpcMessagesUnique)
  })

  it("reports a message that is both the request and the response of one RPC, at the response", async () => {
    const text = `${HEADER}message Pet {}\n\nservice PetService {\n  rpc Echo(Pet) returns (stream Pet);\n}\n`
    expect(await lintWith(rpcMessagesUnique, text, PETS)).toEqual([
      {
        code: "rpc-messages-unique",
        message: 'RPC "Echo" shares its response message "pets.v1.Pet" with the request of "Echo"',
        path: "services.pets.v1.PetService.methods.Echo.response",
        severity: 1,
      },
    ])
  })

  it("names the RPC of another service with its service, across files", async () => {
    expect(
      await lintModule(rpcMessagesUnique, {
        "pets/v1/a.proto": service("PetService", "GetPet"),
        "pets/v1/b.proto": service("ToyService", "GetToy"),
      }),
    ).toEqual([
      {
        code: "rpc-messages-unique",
        message:
          'RPC "GetToy" shares its response message "google.protobuf.Empty" with the response of "PetService.GetPet"',
        path: "services.pets.v1.ToyService.methods.GetToy.response",
        severity: 1,
      },
    ])
  })

  it("accepts RPCs with messages of their own", async () => {
    const text = `${HEADER}message ARequest {}\n\nmessage AResponse {}\n\nmessage BRequest {}\n\nmessage BResponse {}\n\nservice S {\n  rpc A(ARequest) returns (AResponse);\n  rpc B(BRequest) returns (BResponse);\n}\n`
    expect(await lintWith(rpcMessagesUnique, text, PETS)).toEqual([])
  })
})
