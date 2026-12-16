import { describe, expect, it } from "vite-plus/test"
import { importNotPublic } from "../../../../src/native/protobuf/imports/not-public.ts"
import { expectExamples } from "../../support/lint-with.ts"
import { HEADER, lintModule } from "../support.ts"

describe("import-not-public", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(importNotPublic)
  })

  it("reports each public import at the import, not regular or weak ones", async () => {
    expect(
      await lintModule(importNotPublic, {
        "pets/v1/a.proto": `${HEADER}message A {}\n`,
        "pets/v1/b.proto": `${HEADER}message B {}\n`,
        "pets/v1/c.proto": `${HEADER}message C {}\n`,
        "pets/v1/pets.proto": `${HEADER}import "pets/v1/a.proto";\nimport weak "pets/v1/b.proto";\nimport public "pets/v1/c.proto";\n\nmessage Pet {\n  A a = 1;\n  B b = 2;\n}\n`,
      }),
    ).toEqual([
      {
        code: "import-not-public",
        message: 'Import "pets/v1/c.proto" is public',
        path: "files.pets/v1/pets.proto.imports.2",
        severity: 1,
      },
    ])
  })
})
