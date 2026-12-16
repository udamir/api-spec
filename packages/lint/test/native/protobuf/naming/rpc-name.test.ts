import { describe, expect, it } from "vite-plus/test"
import { rpcNamePascal } from "../../../../src/native/protobuf/naming/rpc-name.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { HEADER, PETS } from "../support.ts"

describe("rpc-name-pascal", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(rpcNamePascal)
  })

  it("reports RPCs that are not PascalCase, streaming ones included", async () => {
    const text = `${HEADER}message Empty {}\n\nservice PetService {\n  rpc get_pet(Empty) returns (Empty);\n  rpc watchPets(Empty) returns (stream Empty);\n  rpc ListPets(stream Empty) returns (Empty);\n}\n`
    expect(await lintWith(rpcNamePascal, text, PETS)).toEqual([
      {
        code: "rpc-name-pascal",
        message: 'RPC "get_pet" is not PascalCase',
        path: "services.pets.v1.PetService.methods.get_pet",
        severity: 1,
      },
      {
        code: "rpc-name-pascal",
        message: 'RPC "watchPets" is not PascalCase',
        path: "services.pets.v1.PetService.methods.watchPets",
        severity: 1,
      },
    ])
  })
})
