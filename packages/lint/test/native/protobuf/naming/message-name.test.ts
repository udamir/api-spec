import { describe, expect, it } from "vite-plus/test"
import { messageNamePascal } from "../../../../src/native/protobuf/naming/message-name.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { HEADER, PETS } from "../support.ts"

describe("message-name-pascal", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(messageNamePascal)
  })

  it("reports top-level, nested and group messages that are not PascalCase", async () => {
    const text =
      'syntax = "proto2";\n\npackage pets.v1;\n\nmessage Pet {\n  message pet_tag {}\n  optional group Extra = 1 {}\n}\n\nmessage petOwner {}\n'
    expect(await lintWith(messageNamePascal, text, PETS)).toEqual([
      {
        code: "message-name-pascal",
        message: 'Message "pet_tag" is not PascalCase',
        path: "components.messages.pets.v1.Pet.pet_tag",
        severity: 1,
      },
      {
        code: "message-name-pascal",
        message: 'Message "petOwner" is not PascalCase',
        path: "components.messages.pets.v1.petOwner",
        severity: 1,
      },
    ])
  })

  it("accepts PascalCase messages in editions", async () => {
    expect(
      await lintWith(messageNamePascal, 'edition = "2023";\n\npackage pets.v1;\n\nmessage PetV2 {}\n', PETS),
    ).toEqual([])
    expect(await lintWith(messageNamePascal, `${HEADER}message HTTPStatus {}\n`, PETS)).toEqual([])
  })
})
