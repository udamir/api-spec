// Resources: local pointers of a raw document (document mode, with the references Spectral's resolver leaves as
// `{ $ref }`) and Ajv's resolution by base URI, anchors and registered resources (standalone mode). Expected values
// follow Ajv 8's `getSchemaRefs`/`resolveSchema`; the indexing errors are the messages Ajv throws (checked against
// Ajv in the differential tests of standalone.test.ts).

import { describe, expect, it } from "vite-plus/test"
import { Resources } from "../../src/compile/resources.ts"

describe("Resources in document mode", () => {
  const doc = {
    components: {
      schemas: {
        "a/b": { type: "string" },
        "%": { type: "number" },
        Node: { properties: { next: { $ref: "#/components/schemas/Node" } } },
        Broken: { $ref: "#/components/schemas/Missing" },
        External: { $ref: "other.json#/x" },
      },
    },
    list: [{ type: "boolean" }],
  }
  const resources = new Resources(doc, { idKey: null, cuts: true })

  it("reads local pointers with or without '#', decoding '~1' and '%' escapes", () => {
    const string = doc.components.schemas["a/b"]
    expect(resources.get("/components/schemas/a~1b")).toBe(string)
    expect(resources.get("#/components/schemas/a~1b")).toBe(string)
    expect(resources.get("#/components/schemas/%25")).toBe(doc.components.schemas["%"])
    expect(resources.get("/list/0")).toBe(doc.list[0])
    expect(resources.get("")).toBe(doc)
  })

  it("caches pointers, including absent ones", () => {
    expect(resources.get("/components/missing")).toBeUndefined()
    expect(resources.get("/components/missing")).toBeUndefined()
    expect(resources.get("/list/0/type/deeper")).toBeUndefined()
    expect(resources.get("/components/schemas/a~1b")).toBe(resources.get("/components/schemas/a~1b"))
  })

  it("keeps the cut (cyclic) and broken references Spectral's resolver leaves unresolved", () => {
    const next = doc.components.schemas.Node.properties.next
    expect(resources.cut.has(next)).toBe(true)
    expect(resources.broken.has(doc.components.schemas.Broken)).toBe(true)
    expect(resources.cut.has(doc.components.schemas.Broken)).toBe(false)
  })

  it("resolves local references only", () => {
    const site = doc.components.schemas.Node
    expect(resources.locate(site, "#/components/schemas/Node")).toEqual([site, resources])
    expect(resources.resolve(site, "#/components/schemas/Node")).toBe(site)
    expect(resources.resolve(site, "#/components/schemas/Missing")).toBeUndefined()
    expect(resources.resolve(site, "other.json#/x")).toBeUndefined()
  })

  it("has no ids: no base URIs, one family, no indexing issues", () => {
    expect(resources.baseOf(doc.components.schemas.Node)).toBe("")
    expect(resources.familyOf(doc.components.schemas.Node)).toBe(doc)
    expect(resources.issues).toEqual([])
  })

  it("computes no cuts when asked not to", () => {
    const plain = new Resources(doc, { idKey: null, cuts: false })
    expect(plain.cut.size).toBe(0)
    expect(plain.broken.size).toBe(0)
  })
})

describe("Resources in standalone mode", () => {
  const sub = { $id: "sub.json", $anchor: "subAnchor", type: "string" }
  const dynamic = { $dynamicAnchor: "meta", type: "number" }
  const schema = {
    $id: "http://example.com/root.json",
    definitions: { sub, dynamic, plain: { type: "boolean" } },
  }
  const resources = new Resources(schema, { idKey: "$id", cuts: false })

  it("indexes `$id`s resolved against the parent's base", () => {
    expect(resources.baseOf(schema)).toBe("http://example.com/root.json")
    expect(resources.baseOf(sub)).toBe("http://example.com/sub.json")
    expect(resources.baseOf(schema.definitions.plain)).toBe("http://example.com/root.json")
    expect(resources.baseOf({})).toBe("")
    expect(resources.lookup("http://example.com/sub.json")).toEqual([sub, resources])
    expect(resources.lookup("http://example.com/root.json")).toEqual([schema, resources])
  })

  it("resolves JSON pointers inside a resource and anchors", () => {
    expect(resources.lookup("http://example.com/root.json#/definitions/plain")).toEqual([
      schema.definitions.plain,
      resources,
    ])
    expect(resources.lookup("http://example.com/root.json#/definitions/none")).toBeUndefined()
    expect(resources.lookup("http://example.com/sub.json#subAnchor")).toEqual([sub, resources])
    expect(resources.lookup("http://example.com/root.json#meta")).toEqual([dynamic, resources])
    expect(resources.lookup("http://example.com/root.json#unknown")).toBeUndefined()
  })

  it("resolves a reference against the base of the schema that holds it", () => {
    expect(resources.resolve(sub, "#subAnchor")).toBe(sub)
    expect(resources.resolve(schema.definitions.plain, "#/definitions/sub")).toBe(sub)
    expect(resources.resolve(schema.definitions.plain, "sub.json")).toBe(sub)
  })

  it("consults the parent resources for unknown ids, and only then", () => {
    expect(resources.lookup("http://example.com/other.json")).toBeUndefined()
    const other = { $id: "http://example.com/other.json", type: "null" }
    const withParent = new Resources(schema, { idKey: "$id", cuts: false })
    withParent.parent = new Resources(other, { idKey: "$id", cuts: false })
    const found = withParent.lookup("http://example.com/other.json")
    expect(found?.[0]).toBe(other)
    expect(found?.[1]).toBe(withParent.parent)
    expect(withParent.lookup("http://example.com/sub.json")).toEqual([sub, withParent])
  })

  it("knows the resource tree each schema belongs to", () => {
    expect(resources.familyOf(sub)).toBe(schema)
    expect(resources.familyOf({})).toBe(schema)
    const extra = { $id: "http://example.com/extra.json", items: { type: "string" } }
    resources.addResource(extra, "$id")
    expect(resources.familyOf(extra.items)).toBe(extra)
    expect(resources.lookup("http://example.com/extra.json")).toEqual([extra, resources])
  })

  it("registers an added resource by its id and by its key, as Ajv's addSchema(schema, key)", () => {
    const keyed = { type: "string" }
    const both = { $id: "http://example.com/both.json", type: "number" }
    const target = new Resources({}, { idKey: "$id", cuts: false })
    target.addResource(keyed, "$id", "my-key")
    target.addResource(both, "$id", "both-key")
    expect(target.lookup("my-key")).toEqual([keyed, target])
    expect(target.lookup("both-key")).toEqual([both, target])
    expect(target.lookup("http://example.com/both.json")).toEqual([both, target])
    expect(target.issues).toEqual([])
  })

  it("has an empty base for a root without `$id`", () => {
    const root = { definitions: { a: { type: "string" } } }
    const plain = new Resources(root, { idKey: "$id", cuts: false })
    expect(plain.baseOf(root)).toBe("")
    expect(plain.resolve(root, "#/definitions/a")).toBe(root.definitions.a)
    expect(plain.lookup("#/definitions/a")).toEqual([root.definitions.a, plain])
  })

  it("indexes a non-object root without failing", () => {
    const plain = new Resources(true, { idKey: "$id", cuts: false })
    expect(plain.lookup("")).toEqual([true, plain])
    expect(plain.familyOf({})).toBe(true)
  })
})

describe("Resources in draft 4 (`id`)", () => {
  it("registers fragment ids as anchors of the base resource", () => {
    const foo = { id: "#foo", type: "string" }
    const schema = { id: "http://example.com/d4.json", definitions: { foo } }
    const resources = new Resources(schema, { idKey: "id", cuts: false })
    expect(resources.baseOf(foo)).toBe("http://example.com/d4.json#foo")
    expect(resources.lookup("http://example.com/d4.json#foo")).toEqual([foo, resources])
    expect(resources.resolve(schema, "#foo")).toBe(foo)
  })

  it("ignores `$id` in draft 4 and `id` in later drafts", () => {
    const schema = { definitions: { a: { $id: "http://example.com/a.json" }, b: { id: "http://example.com/b.json" } } }
    const d4 = new Resources(schema, { idKey: "id", cuts: false })
    expect(d4.lookup("http://example.com/a.json")).toBeUndefined()
    expect(d4.lookup("http://example.com/b.json")?.[0]).toBe(schema.definitions.b)
    const d7 = new Resources(schema, { idKey: "$id", cuts: false })
    expect(d7.lookup("http://example.com/b.json")).toBeUndefined()
    expect(d7.lookup("http://example.com/a.json")?.[0]).toBe(schema.definitions.a)
  })
})

describe("Resources indexing issues (what Ajv's getSchemaRefs throws)", () => {
  it("reports an invalid anchor", () => {
    const resources = new Resources({ definitions: { a: { $anchor: "1bad" } } }, { idKey: "$id", cuts: false })
    expect(resources.issues).toEqual(['invalid anchor "1bad"'])
  })

  it("ignores anchors that are not strings", () => {
    const resources = new Resources(
      { definitions: { a: { $anchor: 1, $dynamicAnchor: null } } },
      {
        idKey: "$id",
        cuts: false,
      },
    )
    expect(resources.issues).toEqual([])
  })

  it("reports an id that resolves to different schemas, but not to equal ones", () => {
    const different = {
      definitions: {
        a: { $id: "http://example.com/a", type: "string" },
        b: { $id: "http://example.com/a", type: "number" },
      },
    }
    expect(new Resources(different, { idKey: "$id", cuts: false }).issues).toEqual([
      'reference "http://example.com/a" resolves to more than one schema',
    ])
    const same = {
      definitions: {
        a: { $id: "http://example.com/a", type: "string" },
        b: { $id: "http://example.com/a", type: "string" },
      },
    }
    expect(new Resources(same, { idKey: "$id", cuts: false }).issues).toEqual([])
  })

  it("reports an anchor defined twice in one resource", () => {
    const schema = { $defs: { a: { $anchor: "x", type: "string" }, b: { $anchor: "x", type: "number" } } }
    expect(new Resources(schema, { idKey: "$id", cuts: false }).issues).toEqual([
      'reference "#x" resolves to more than one schema',
    ])
  })
})
