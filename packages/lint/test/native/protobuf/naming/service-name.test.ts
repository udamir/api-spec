import { describe, expect, it } from "vite-plus/test"
import { serviceNamePascal } from "../../../../src/native/protobuf/naming/service-name.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { HEADER, PETS } from "../support.ts"

describe("service-name-pascal", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(serviceNamePascal)
  })

  it("reports a service that is not PascalCase, at the service", async () => {
    const text = `${HEADER}message Empty {}\n\nservice petService {\n  rpc Ping(Empty) returns (Empty);\n}\n\nservice Pets {}\n`
    expect(await lintWith(serviceNamePascal, text, PETS)).toEqual([
      {
        code: "service-name-pascal",
        message: 'Service "petService" is not PascalCase',
        path: "services.pets.v1.petService",
        severity: 1,
      },
    ])
  })
})
