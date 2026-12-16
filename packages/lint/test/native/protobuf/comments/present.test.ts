import { describe, expect, it } from "vite-plus/test"
import { commentPresent } from "../../../../src/native/protobuf/comments/present.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { HEADER, PETS } from "../support.ts"

const ALL = ["services", "rpcs", "messages", "fields", "enums"]

const TEXT = `${HEADER}message Pet {\n  string name = 1;\n  message Tag {}\n}\n\nenum Size {\n  SIZE_UNSPECIFIED = 0;\n}\n\nservice PetService {\n  rpc GetPet(Pet) returns (Pet);\n}\n`

const messages = async (kinds: string[]): Promise<string[]> =>
  (await lintWith(commentPresent, TEXT, { ...PETS, options: { kinds } })).map((result) => result.message)

describe("comment-present", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(commentPresent)
  })

  it("reports services, RPCs and messages without a comment by default, at each definition", async () => {
    expect(await lintWith(commentPresent, TEXT, PETS)).toEqual([
      {
        code: "comment-present",
        message: 'Message "Pet" has no comment',
        path: "components.messages.pets.v1.Pet",
        severity: 1,
      },
      {
        code: "comment-present",
        message: 'Message "Tag" has no comment',
        path: "components.messages.pets.v1.Pet.Tag",
        severity: 1,
      },
      {
        code: "comment-present",
        message: 'Service "PetService" has no comment',
        path: "services.pets.v1.PetService",
        severity: 1,
      },
      {
        code: "comment-present",
        message: 'RPC "GetPet" has no comment',
        path: "services.pets.v1.PetService.methods.GetPet",
        severity: 1,
      },
    ])
  })

  it("checks the kinds the option names", async () => {
    expect(await messages(ALL)).toEqual([
      'Enum "Size" has no comment',
      'Message "Pet" has no comment',
      'Message "Tag" has no comment',
      'Field "Pet.name" has no comment',
      'Service "PetService" has no comment',
      'RPC "GetPet" has no comment',
    ])
    expect(await messages([])).toEqual([])
  })

  it("accepts leading, trailing and block comments, and counts a blank comment as none", async () => {
    const text = `${HEADER}/* A pet. */\nmessage Pet {\n  string name = 1; // Its name.\n}\n\n//\nenum Size {\n  SIZE_UNSPECIFIED = 0;\n}\n`
    expect(
      (await lintWith(commentPresent, text, { ...PETS, options: { kinds: ALL } })).map((result) => result.message),
    ).toEqual(['Enum "Size" has no comment'])
  })
})
