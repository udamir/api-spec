import { describe, expect, it } from "vite-plus/test"
import { oneofNameSnake } from "../../../../src/native/protobuf/naming/oneof-name.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { HEADER, PETS } from "../support.ts"

describe("oneof-name-snake", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(oneofNameSnake)
  })

  it("reports a oneof that is not lower_snake_case, at the oneof", async () => {
    const text = `${HEADER}message Pet {\n  oneof petKind {\n    string dog = 1;\n  }\n}\n`
    expect(await lintWith(oneofNameSnake, text, PETS)).toEqual([
      {
        code: "oneof-name-snake",
        message: 'Oneof "petKind" is not lower_snake_case',
        path: "components.messages.pets.v1.Pet.oneofs.petKind",
        severity: 1,
      },
    ])
  })

  it("does not see the synthetic oneof of a proto3 optional field", async () => {
    expect(await lintWith(oneofNameSnake, `${HEADER}message Pet {\n  optional string name = 1;\n}\n`, PETS)).toEqual([])
  })
})
