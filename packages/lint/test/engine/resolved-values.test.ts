// Values by need (stage T3, `resolved-values.ts`): the resolved tree the engine materializes from the bundle against
// the resolver's (`createInventory(bundle).resolved`, api-ref-bundler 1.1's cut-mode
// dereference): the same tree, and every place of it mapped to the same origin, through the bundle path the port
// reports (`bundlePath`, then the bundle's mapping) and through Spectral's resolved-path mapping
// (`inventory.origin(path, true)`). Crafted documents (cycles, chains, aliases, failed and external references, hoisted
// definitions); the corpora are `scripts/check-resolved-values.ts`' (in `check:walk`).

import type { JsonPath } from "../../src/core/index.ts"
import { parseDocument } from "../../src/parse/index.ts"
import { resolvedValues } from "../../src/engine/resolved-values.ts"
import { bundle, createInventory, type Bundle, type InventoryOrigin } from "../../src/resolve/index.ts"
import { describe, expect, it } from "vite-plus/test"

const ROOT = "/__resolved__"

/** Bundles in-memory documents (names relative to a virtual root). */
const bundleOf = async (documents: Readonly<Record<string, string>>, entry: string): Promise<Bundle> =>
  bundle(parseDocument(documents[entry] ?? "", `${ROOT}/${entry}`), {
    readFile: (uri) => {
      const text = documents[uri.slice(ROOT.length + 1)]
      return text === undefined ? Promise.reject(new Error(`ENOENT: ${uri}`)) : Promise.resolve(text)
    },
    parse: (content, uri) => parseDocument(content, uri, { referenced: true }),
    root: "/",
  })

/** Every path of a tree (objects once per place), with a missing member below some of them. */
const pathsOf = (tree: unknown, limit: number): JsonPath[] => {
  const paths: JsonPath[] = []
  const stack: [unknown, JsonPath][] = [[tree, []]]
  for (let item = stack.pop(); item !== undefined && paths.length < limit; item = stack.pop()) {
    const [node, path] = item
    paths.push(path, [...path, "missing", "below"])
    if (typeof node === "object" && node !== null)
      for (const key of Object.keys(node)) stack.push([Reflect.get(node, key), [...path, key]])
  }
  return paths
}

const originKey = (origin: InventoryOrigin | null): string =>
  origin === null ? "null" : JSON.stringify([origin.document.source, origin.path, origin.missing])

/** The port's tree equals the resolver's, and each place maps to the resolver's origin. */
const expectSame = (bundled: Bundle, limit = 20_000): void => {
  const inventory = createInventory(bundled)
  const port = resolvedValues(bundled.document.data, bundled.entry.data)
  expect(port.tree).toEqual(inventory.resolved)
  const differences = pathsOf(inventory.resolved, limit).flatMap((path) => {
    const expected = originKey(inventory.origin(path, true))
    const actual = originKey(inventory.origin(port.bundlePath(path), false))
    return expected === actual ? [] : [`${path.join("/")}: ${actual} instead of ${expected}`]
  })
  expect(differences).toEqual([])
}

const CASES: Readonly<
  Record<string, { readonly documents: Readonly<Record<string, string>>; readonly entry?: string }>
> = {
  "chains, shared targets and siblings": {
    documents: {
      "a.yaml": [
        "a: { $ref: '#/b' }",
        "b: { $ref: '#/c', note: ignored }",
        "c: { x: 1, list: [{ $ref: '#/c/x' }, 2] }",
        "d: { $ref: '#/c' }",
        "e: [{ $ref: '#/a' }]",
      ].join("\n"),
    },
  },
  "cycles: ancestors, the root, stems and loops": {
    documents: {
      "a.yaml": [
        "s:",
        "  A: { properties: { self: { $ref: '#/s/A' }, b: { $ref: '#/s/B' } } }",
        "  B: { properties: { a: { $ref: '#/s/A' }, root: { $ref: '#' }, empty: { $ref: '' } } }",
        "loop1: { $ref: '#/loop2' }",
        "loop2: { $ref: '#/loop1' }",
        "use: [{ $ref: '#/loop1' }, { $ref: '#/s/B/properties' }]",
      ].join("\n"),
    },
  },
  "references that do not resolve": {
    documents: {
      "a.yaml": [
        "missing: { $ref: '#/nothing/here' }",
        "bad: { $ref: '#nope' }",
        "escape: { $ref: '#/a~2b' }",
        "percent: { $ref: '#/%E0%A4%A' }",
        "remote: { $ref: 'https://example.com/x.yaml#/a' }",
        "through: { $ref: '#/hop/value' }",
        "hop: { $ref: '#/target' }",
        "target: { value: { ok: true } }",
        "deep: { inner: { $ref: '#/missing/$ref' } }",
        "arr: [1]",
        "index: [{ $ref: '#/arr/5' }, { $ref: '#/arr/x' }, { $ref: '#/constructor' }, { $ref: '#/arr/0' }]",
        "bad2: { $ref: '#/absent' }",
        "behind: { $ref: '#/bad2/x' }",
      ].join("\n"),
    },
  },
  "pointers through the members of a reference": {
    documents: {
      "a.yaml": [
        "hop: { $ref: '#/x', inner: { $ref: '#/t' }, more: { $ref: '#/hop/inner' } }",
        "x: { y: 1 }",
        "t: { z: 2 }",
        "cross: { $ref: '#/hop/inner' }",
        "deeper: { $ref: '#/hop/more' }",
      ].join("\n"),
    },
  },
  "aliases and arrays": {
    documents: {
      "a.yaml": [
        "shared: &s { ref: { $ref: '#/t' } }",
        "again: *s",
        "t: { name: t }",
        "list: [[{ $ref: '#/t' }], { $ref: '#/list/0' }]",
      ].join("\n"),
    },
  },
  "a root reference": {
    documents: { "a.yaml": "$ref: '#/real'\nreal: { asyncapi: 2.6.0, info: { $ref: '#/i' } }\ni: { title: t }\n" },
  },
  "definitions hoisted from other files": {
    documents: {
      "a.yaml": [
        "asyncapi: 2.6.0",
        "channels:",
        "  one: { $ref: 'channels.yaml#/one' }",
        "  two: { publish: { message: { $ref: 'messages.yaml#/m' } } }",
        "components: { schemas: { local: { type: string } } }",
      ].join("\n"),
      "channels.yaml": "one: { subscribe: { message: { $ref: 'messages.yaml#/m' } } }\n",
      "messages.yaml": "m: { payload: { $ref: '#/p' } }\np: { type: object, properties: { self: { $ref: '#/p' } } }\n",
    },
  },
  "a missing file": {
    documents: {
      "a.yaml": [
        "servers: { s: { $ref: 'gone.yaml#/s' } }",
        "channels: { c: { servers: [{ $ref: '#/servers/s' }] } }",
        "operations: { o: { channel: { $ref: '#/channels/c' } } }",
      ].join("\n"),
    },
  },
}

describe("values by need", () => {
  it.each(Object.entries(CASES))("is the resolver's: %s", async (_name, { documents, entry = "a.yaml" }) => {
    expectSame(await bundleOf(documents, entry))
  })

  it("is the value itself for a document that is no object", () => {
    const resolved = resolvedValues("text", "text")
    expect(resolved.tree).toBe("text")
    expect(resolved.bundlePath(["a"])).toEqual(["a"])
  })

  it("is built once per bundle", async () => {
    const bundled = await bundleOf(CASES["chains, shared targets and siblings"]?.documents ?? {}, "a.yaml")
    const data = bundled.document.data
    expect(resolvedValues(data, data)).toBe(resolvedValues(data, data))
  })
})
