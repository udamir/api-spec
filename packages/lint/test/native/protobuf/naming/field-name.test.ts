import { describe, expect, it } from "vite-plus/test"
import { fieldNameSnake } from "../../../../src/native/protobuf/naming/field-name.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { HEADER, PETS } from "../support.ts"

const at = (field: string, path: string) => ({
  code: "field-name-snake",
  message: `Field "Pet.${field}" is not lower_snake_case`,
  path: `components.messages.pets.v1.Pet.properties.${path}`,
  severity: 1,
})

describe("field-name-snake", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(fieldNameSnake)
  })

  it("reports plain, map, repeated and oneof fields that are not lower_snake_case", async () => {
    const text = `${HEADER}message Pet {\n  string Name = 1;\n  map<string, string> tagsByKey = 2;\n  repeated string nick_Names = 3;\n  oneof kind {\n    string dogBreed = 4;\n  }\n  string owner_id2 = 5;\n}\n`
    expect(await lintWith(fieldNameSnake, text, PETS)).toEqual([
      at("Name", "Name"),
      at("dogBreed", "dogBreed"),
      at("nick_Names", "nick_Names"),
      at("tagsByKey", "tagsByKey"),
    ])
  })

  it("names a field of a nested message by the nested message", async () => {
    const text =
      'syntax = "proto2";\n\npackage pets.v1;\n\nmessage Pet {\n  message Tag {\n    optional string Value = 1;\n  }\n}\n'
    expect((await lintWith(fieldNameSnake, text, PETS)).map((result) => result.message)).toEqual([
      'Field "Tag.Value" is not lower_snake_case',
    ])
  })
})
