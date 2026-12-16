import { describe, expect, it } from "vite-plus/test"
import {
  parsedOverlap,
  parseTemplate,
  sameTemplate,
  templateKey,
  templatesOverlap,
  templateVariables,
} from "../../../../src/native/shared/paths/index.ts"

describe("path templates", () => {
  it("list their variables", () => {
    expect(templateVariables("/pets/{petId}/photos/{photo}.{ext}")).toEqual(["petId", "photo", "ext"])
    expect(templateVariables("/a/{b")).toEqual([])
    expect(templateVariables("a/{}")).toEqual([""])
  })

  it("are the same path with other variable names", () => {
    expect(templateKey("/a/{id}/b")).toBe("/a/{}/b")
    expect(templateKey("a/{x")).toBe("/a/{x")
    expect(sameTemplate("/a/{id}", "/a/{name}")).toBe(true)
    expect(sameTemplate("/a/{id}", "/a/{id}/b")).toBe(false)
  })

  it("overlap when one request path can match both", () => {
    expect(templatesOverlap("/{kind}/me", "/books/{id}")).toBe(true)
    expect(templatesOverlap("/a/{id}", "/a/{name}")).toBe(true)
    expect(templatesOverlap("/a/b", "/a/b")).toBe(true)
    expect(templatesOverlap("/a/b", "/a/c")).toBe(false)
    expect(templatesOverlap("/a", "/a/b")).toBe(false)
    expect(templatesOverlap("/a/v{n}", "/a/v1")).toBe(true)
    expect(templatesOverlap("/a/x1", "/a/v{n}")).toBe(false)
    expect(templatesOverlap("/f/{id}.json", "/f/{name}.xml")).toBe(false)
    expect(templatesOverlap("/f/{id}.json", "/f/a{name}")).toBe(true)
    expect(templatesOverlap("/f/a{id}", "/f/b{id}")).toBe(false)
    expect(templatesOverlap("/f/{a}.{b}", "/f/{c}")).toBe(true)
  })

  it("compare parsed templates as their text", () => {
    const template = parseTemplate("/a/v{n}")
    expect(template.key).toBe("/a/v{}")
    for (const other of ["/a/v1", "/a/v2", "/a/x1", "/a/{m}", "/a"])
      expect(parsedOverlap(template, parseTemplate(other))).toBe(templatesOverlap("/a/v{n}", other))
    expect(parsedOverlap(parseTemplate("/a/b"), template)).toBe(false)
    expect(templateVariables("/a/b")).toEqual([])
    expect(templateVariables("/a/{b}{c}/{d")).toEqual(["b", "c"])
  })
})
