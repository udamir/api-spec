import { describe, expect, it } from "vite-plus/test"
import { isObjectLike } from "../../../src/core/base.ts"
import { DocumentValidator } from "../../../src/document/validator.ts"
import {
  OPEN,
  closedCopy,
  closedView,
  type CopyOptions,
  type ClosedView,
} from "../../../src/examples/check/closed-objects.ts"
import { schemaPositions } from "../../../src/examples/sites/sites.ts"
import type { SchemaPosition } from "../../../src/examples/types.ts"

const schemasOf = (doc: object): readonly SchemaPosition[] => schemaPositions(doc, "oas3_0")

/** The view as a document: every object read through the overlay, shared objects shared (as `structuredClone` keeps them). */
const materialize = (view: ClosedView): unknown => {
  const read = (value: unknown): unknown => (isObjectLike(value) ? (view.overlay.get(value) ?? value) : value)
  const copies = new Map<unknown, unknown>()
  const copy = (value: unknown): unknown => {
    const current = read(value)
    if (!isObjectLike(current)) return current
    const known = copies.get(current)
    if (known !== undefined) return known
    const out: Record<string, unknown> | unknown[] = Array.isArray(current) ? [] : {}
    copies.set(current, out)
    for (const [key, member] of Object.entries(current)) Reflect.set(out, key, copy(member))
    return out
  }
  return copy(view.document)
}

const shared = { type: "object", properties: { s: { type: "string" } } }

/** A document with what the transform changes: closed schemas, branches, chains, mappings, bounds, shared objects. */
const tricky = {
  openapi: "3.0.3",
  info: { title: "t", version: "1" },
  paths: {},
  components: {
    schemas: {
      Pet: {
        discriminator: {
          propertyName: "kind",
          mapping: { dog: "#/components/schemas/Dog", cat: "Cat", hound: "#/components/schemas/Dog" },
        },
        oneOf: [{ $ref: "#/components/schemas/Dog" }, { $ref: "#/components/schemas/Chain" }],
        properties: { kind: { type: "string" } },
      },
      Dog: {
        properties: { kind: { type: "string" } },
        maximum: 3,
        exclusiveMaximum: true,
        minimum: 1,
        exclusiveMinimum: 2,
      },
      Chain: { $ref: "#/components/schemas/Dog" },
      Loop1: { $ref: "#/components/schemas/Loop2" },
      Loop2: { $ref: "#/components/schemas/Loop1" },
      Combo: {
        allOf: [
          { $ref: "#/components/schemas/Dog" },
          { $ref: "#/components/schemas/Loop1" },
          { $ref: "external.yaml#/X" },
          { $ref: "#bad" },
          { $ref: "#/components/schemas/Missing/deeper" },
          { $ref: "#/info/title/x" },
        ],
        not: { $ref: "#/components/schemas/Dog" },
        properties: { a: shared, b: shared },
      },
      Open: { properties: { x: {} }, unevaluatedProperties: true, exclusiveMinimum: false },
      Shared: shared,
    },
  },
}

const OPTIONS: readonly CopyOptions[] = [
  { closed: true, draft4: true },
  { closed: true, draft4: false },
  { closed: false, draft4: true },
  { closed: false, draft4: false },
]

describe("closedCopy", () => {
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
    const copy = closedCopy(doc, schemasOf(doc), { closed: true, draft4: true })
    const pet = (copy["components"] as { schemas: { Pet: { discriminator: { mapping: unknown } } } }).schemas.Pet
    expect(pet.discriminator.mapping).toEqual({ dog: `#/${OPEN}/0`, cat: "Cat" })
  })
})

describe("closedView", () => {
  it.each(OPTIONS)("reads as the copy: %j", (options) => {
    const before = structuredClone(tricky)
    const view = closedView(tricky, schemasOf(tricky), options)
    expect(materialize(view)).toEqual(closedCopy(tricky, schemasOf(tricky), options))
    expect(tricky).toEqual(before)
    expect(view.document).not.toBe(tricky)
  })

  it("changes only the objects the transform writes, each copied once", () => {
    const view = closedView(tricky, schemasOf(tricky), { closed: true, draft4: true })
    const { schemas } = tricky.components
    expect(view.overlay.get(schemas.Dog)).toEqual({
      properties: { kind: { type: "string" } },
      exclusiveMaximum: 3,
      minimum: 1,
      exclusiveMinimum: 2,
      unevaluatedProperties: false,
    })
    expect(view.overlay.has(schemas.Open)).toBe(true)
    expect(view.overlay.has(schemas.Loop1)).toBe(false)
    expect(view.overlay.has(shared.properties.s)).toBe(false)
  })

  it("a root that is not an object has no schemas", () => {
    expect(closedView([1], [], { closed: true, draft4: true }).document).toEqual({ [OPEN]: [] })
  })

  it("validates as the copy", () => {
    const options = { dialect: "draft2020-12", metaValidation: "off", cycles: "follow", discriminator: true } as const
    const view = closedView(tricky, schemasOf(tricky), { closed: true, draft4: true })
    const onView = new DocumentValidator(view.document, { ...options, overlay: view.overlay })
    const copy = closedCopy(tricky, schemasOf(tricky), { closed: true, draft4: true })
    const onCopy = new DocumentValidator(copy, options)
    const values = [{ kind: "dog", extra: 1 }, { kind: "cat" }, { a: { s: 1, t: 2 } }, 3, { kind: 1 }]
    for (const name of ["Pet", "Dog", "Combo", "Open", "Chain"])
      for (const value of values) {
        const pointer = `#/components/schemas/${name}`
        const viewNode = onView.nodeAt(pointer)
        const copyNode = onCopy.nodeAt(pointer)
        expect(viewNode && copyNode).toBeDefined()
        if (viewNode === undefined || copyNode === undefined) continue
        expect(onView.check(viewNode, value, { allErrors: true })).toEqual(
          onCopy.check(copyNode, value, { allErrors: true }),
        )
      }
  })
})
