import { describe, expect, it } from "vite-plus/test"
import { onSchema } from "../../../../src/native/graphql/sdl/rule.ts"
import type { SchemaView } from "../../../../src/native/graphql/sdl/schema.ts"
import { recordingContext } from "../support.ts"

describe("onSchema", () => {
  it("runs the check once with the document's schema, and not without one", () => {
    const seen: SchemaView[] = []
    const visit = onSchema((schema) => seen.push(schema)).paths?.graphapi?.visit
    const { ctx } = recordingContext()
    visit?.({ value: { graphapi: "1.0", queries: { a: { type: "Int" } } } } as never, ctx)
    visit?.({ value: { graphapi: "1.0" } } as never, ctx)
    expect(seen.map((schema) => [...schema.types.keys()])).toEqual([["Query"]])
  })
})
