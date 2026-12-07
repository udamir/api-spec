// Documents with reference chains deeper than any stack (robustness, roadmap hardening): `n` schemas, each leading to
// the next one through a plain `$ref` (`chain`), a `$ref` with siblings (`composed`), a property whose schema is a
// `$ref` (`nesting`: the resolved tree nests `n` levels deep), or the same through `allOf` items (`allOf`). The struct
// walk, the followed walk and the collectors must walk them without recursion; the bundler (a dependency) cannot, so
// the robustness suite lints them with the reference graph left out (`index.hasRefs: false`) as well.

/** The shapes of a chain of `n` schemas. */
export const CHAIN_SHAPES = ["chain", "composed", "nesting", "allOf"] as const

export type ChainShape = (typeof CHAIN_SHAPES)[number]

const ref = (i: number): Record<string, unknown> => ({ $ref: `#/components/schemas/A${String(i)}` })

const LINKS: Readonly<Record<ChainShape, (i: number) => Record<string, unknown>>> = {
  chain: (i) => ref(i + 1),
  composed: (i) => ({ ...ref(i + 1), description: `d${String(i)}` }),
  nesting: (i) => ({ type: "object", properties: { a: ref(i + 1) } }),
  allOf: (i) => ({ allOf: [ref(i + 1)], description: `d${String(i)}` }),
}

/** The schemas `A0` … `A(n-1)` of a chain: each leads to the next, the last is a string with an invalid example. */
export const chainSchemas = (shape: ChainShape, n: number): Record<string, unknown> => {
  const schemas: Record<string, unknown> = {}
  for (let i = 0; i < n - 1; i++) schemas[`A${String(i)}`] = LINKS[shape](i)
  schemas[`A${String(n - 1)}`] = { type: "string", example: 1 }
  return schemas
}

/** An OpenAPI 3.0 document whose one operation's response schema is the head of the chain. */
export const chainDocument = (shape: ChainShape, n: number): Record<string, unknown> => ({
  openapi: "3.0.3",
  info: { title: "t", version: "1" },
  paths: {
    "/a": {
      get: {
        responses: {
          "200": { description: "ok", content: { "application/json": { schema: ref(0), example: { a: 1 } } } },
        },
      },
    },
  },
  components: { schemas: chainSchemas(shape, n) },
})
