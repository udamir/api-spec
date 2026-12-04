import { describe, expect, it } from "vite-plus/test"
import { buildModel, detectFormats } from "@fast-lint/model"
import { OPEN, redoclyCopy } from "./redocly-copy.ts"

describe("redoclyCopy", () => {
  it("points a discriminator mapping at the open copy its branch now names", () => {
    const doc = {
      openapi: "3.0.3",
      info: { title: "t", version: "1" },
      paths: {},
      components: {
        schemas: {
          Pet: {
            discriminator: { propertyName: "kind", mapping: { dog: "#/components/schemas/Dog", cat: "Cat" } },
            oneOf: [{ $ref: "#/components/schemas/Dog" }],
          },
          Dog: { properties: { kind: { type: "string" } } },
        },
      },
    }
    const schemas = buildModel(doc, detectFormats(doc)).nodes("oas:Schema")
    const copy = redoclyCopy(doc, schemas, { closed: true, draft4: true })
    const pet = (copy["components"] as { schemas: { Pet: { discriminator: { mapping: unknown } } } }).schemas.Pet
    expect(pet.discriminator.mapping).toEqual({ dog: `#/${OPEN}/0`, cat: "Cat" })
  })
})
