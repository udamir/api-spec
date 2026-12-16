// A document read through an overlay (`DocumentValidatorOptions.overlay`): replaced objects are what the validator
// prepares, resolves and searches for cut references, as if the document had been copied with them.

import { describe, expect, it } from "vite-plus/test"
import { DocumentValidator } from "../../src/document/validator.ts"

const OPTIONS = { dialect: "draft2020-12", metaValidation: "off" } as const

const nodeAt = (validator: DocumentValidator, pointer: string) => {
  const node = validator.nodeAt(pointer)
  if (node === undefined) throw new Error(`no schema at ${pointer}`)
  return node
}

describe("a document overlay", () => {
  it("prepares and resolves the replacing objects", () => {
    const b = { type: "string" }
    const document = { a: { $ref: "#/b" }, b, n: { properties: { x: b } } }
    const overlay = new Map<object, object>([[b, { type: "integer" }]])
    const plain = new DocumentValidator(document, OPTIONS)
    const viewed = new DocumentValidator(document, { ...OPTIONS, overlay })
    expect(plain.check(nodeAt(plain, "/a"), 1)).not.toBeNull()
    expect(viewed.check(nodeAt(viewed, "/a"), 1)).toBeNull()
    expect(viewed.check(nodeAt(viewed, "/b"), 1)).toBeNull()
    expect(viewed.check(nodeAt(viewed, "/n"), { x: "s" })).not.toBeNull()
  })

  it("finds cut references through it", () => {
    const b = { type: "string" }
    const document = { a: { $ref: "#/b" }, b }
    const overlay = new Map<object, object>([[b, { properties: { next: { $ref: "#/a" } } }]])
    const cut = new DocumentValidator(document, { ...OPTIONS, overlay })
    expect(cut.check(nodeAt(cut, "/a"), {})).toBe("skip")
    const followed = new DocumentValidator(document, { ...OPTIONS, overlay, cycles: "follow" })
    expect(followed.check(nodeAt(followed, "/a"), { next: {} })).toBeNull()
  })

  it("reads a discriminator, its mapping and its branches through it", () => {
    const mapping = { d: "#/Dog" }
    const discriminator = { propertyName: "kind", mapping }
    const branch = { $ref: "#/Dog" }
    const document = {
      Pet: { discriminator, oneOf: [branch], required: ["kind"] },
      Dog: { properties: { kind: { const: "d" } }, required: ["bark"] },
      Open: { properties: { kind: { type: "string" } } },
    }
    const options = { ...OPTIONS, discriminator: true } as const
    const outcome = (overlay: Map<object, object>) => {
      const validator = new DocumentValidator(document, { ...options, overlay })
      return validator.check(nodeAt(validator, "/Pet"), { kind: "d" })
    }
    const open = { $ref: "#/Open" }
    expect(outcome(new Map())).not.toBeNull()
    expect(outcome(new Map<object, object>([[branch, open]]))).not.toBeNull()
    expect(outcome(new Map<object, object>([[mapping, { d: "#/Open" }]]))).not.toBeNull()
    expect(
      outcome(
        new Map<object, object>([
          [branch, open],
          [mapping, { d: "#/Open" }],
        ]),
      ),
    ).toBeNull()
    expect(
      outcome(
        new Map<object, object>([
          [branch, open],
          [discriminator, { propertyName: "kind", mapping: { d: "#/Open" } }],
        ]),
      ),
    ).toBeNull()
  })

  it("needs metaValidation: off and no nullableMessage", () => {
    const overlay = new Map<object, object>()
    expect(() => new DocumentValidator({}, { overlay })).toThrow(TypeError)
    expect(() => new DocumentValidator({}, { ...OPTIONS, overlay, nullableMessage: true })).toThrow(TypeError)
    expect(() => new DocumentValidator({}, { ...OPTIONS, overlay })).not.toThrow()
  })
})
