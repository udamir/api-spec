import { describe, expect, it } from "vite-plus/test"
import { importUsed } from "../../../../src/native/protobuf/imports/used.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { HEADER, lintModule, PETS } from "../support.ts"

const unused = (file: string, index: number, path: string) => ({
  code: "import-used",
  message: `Import "${path}" is not used`,
  path: `files.${file}.imports.${index}`,
  severity: 1,
})

describe("import-used", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(importUsed)
  })

  it("counts field, map, repeated, RPC and enum types as uses", async () => {
    expect(
      await lintModule(importUsed, {
        "pets/v1/types.proto": `${HEADER}message Tag {}\n\nmessage Owner {}\n\nenum Size {\n  SIZE_UNSPECIFIED = 0;\n}\n`,
        "pets/v1/maps.proto": `${HEADER}import "pets/v1/types.proto";\n\nmessage Pet {\n  map<string, Tag> tags = 1;\n}\n`,
        "pets/v1/lists.proto": `${HEADER}import "pets/v1/types.proto";\n\nmessage Pets {\n  repeated Size sizes = 1;\n}\n`,
        "pets/v1/rpcs.proto": `${HEADER}import "pets/v1/types.proto";\n\nservice PetService {\n  rpc GetOwner(Owner) returns (Owner);\n}\n`,
      }),
    ).toEqual([])
  })

  it("reports unused imports, weak ones and missing ones, at the import", async () => {
    expect(
      await lintModule(importUsed, {
        "pets/v1/types.proto": `${HEADER}message Tag {}\n`,
        "pets/v1/other.proto": `${HEADER}message Other {}\n`,
        "pets/v1/pets.proto": `${HEADER}import "pets/v1/types.proto";\nimport weak "pets/v1/other.proto";\nimport "google/protobuf/duration.proto";\n\nmessage Pet {\n  google.protobuf.Duration age = 1;\n}\n`,
      }),
    ).toEqual([
      unused("pets/v1/pets.proto", 0, "pets/v1/types.proto"),
      unused("pets/v1/pets.proto", 1, "pets/v1/other.proto"),
    ])
  })

  it("counts extended messages and custom options as uses", async () => {
    expect(
      await lintModule(importUsed, {
        "pets/v1/base.proto": 'syntax = "proto2";\n\npackage pets.v1;\n\nmessage Base {\n  extensions 100 to 200;\n}\n',
        "pets/v1/opts.proto":
          'syntax = "proto2";\n\npackage pets.v1;\n\nimport "google/protobuf/descriptor.proto";\n\nmessage Rule {\n  optional string pattern = 1;\n}\n\nextend google.protobuf.FieldOptions {\n  optional Rule rule = 50001;\n}\n\nextend google.protobuf.FileOptions {\n  optional string owner = 50002;\n}\n',
        "pets/v1/ext.proto":
          'syntax = "proto2";\n\npackage pets.v1;\n\nimport "pets/v1/base.proto";\n\nextend Base {\n  optional int32 weight = 100;\n}\n',
        "pets/v1/field.proto":
          'syntax = "proto2";\n\npackage pets.v1;\n\nimport "pets/v1/opts.proto";\n\nmessage Pet {\n  optional string name = 1 [(rule).pattern = "a"];\n}\n',
        "pets/v1/file.proto":
          'syntax = "proto2";\n\npackage pets.v1;\n\nimport "pets/v1/opts.proto";\n\noption (owner) = "pets";\n',
      }),
    ).toEqual([])
  })

  it("counts a type re-exported by a public import as a use of the import, and never reports a public import", async () => {
    const files = {
      "pets/v1/types.proto": `${HEADER}message Tag {}\n`,
      "pets/v1/hub.proto": `${HEADER}import public "pets/v1/types.proto";\nimport public "pets/v1/relay.proto";\n`,
      "pets/v1/relay.proto": `${HEADER}import public "pets/v1/types.proto";\nimport public "pets/v1/gone.proto";\n`,
      "pets/v1/pets.proto": `${HEADER}import "pets/v1/hub.proto";\n\nmessage Pet {\n  Tag tag = 1;\n}\n`,
      "pets/v1/none.proto": `${HEADER}import "pets/v1/hub.proto";\n\nmessage None {}\n`,
    }
    expect((await lintModule(importUsed, files)).filter((result) => result.code === "import-used")).toEqual([
      unused("pets/v1/none.proto", 0, "pets/v1/hub.proto"),
    ])
  })

  it("reports an import the document holds nothing of when the file uses no name defined elsewhere", async () => {
    const text = `${HEADER}import "google/protobuf/descriptor.proto";\n\noption java_package = "com.example.pets.v1";\n\nmessage Pet {\n  string name = 1 [deprecated = true];\n}\n`
    expect(await lintWith(importUsed, text, PETS)).toEqual([
      unused("pets/v1/pets.proto", 0, "google/protobuf/descriptor.proto"),
    ])
  })

  it("accepts a file without imports", async () => {
    expect(await lintWith(importUsed, `${HEADER}message Pet {}\n`, PETS)).toEqual([])
  })
})
