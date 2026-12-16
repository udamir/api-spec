import { describe, expect, it } from "vite-plus/test"
import {
  cascade,
  collectDirectives,
  commentRules,
  directiveComments,
  elementsByStart,
  leadingComments,
  pointerPath,
  ruleOfLine,
  stripDirectiveLines,
} from "../../../src/parse/proto/directives.ts"

const at = (file: string, line: number, column: number) => ({ file, start: { line, column } })

describe("comment directives", () => {
  it("reads `aspec:ignore`, one space, then the rule id up to a blank or a comma", () => {
    expect(ruleOfLine("aspec:ignore protoapi-field-names reason")).toBe("protoapi-field-names")
    expect(ruleOfLine("  aspec:ignore a,b")).toBe("a")
    expect(ruleOfLine("aspec:ignore protoapi-field-names")).toBe("protoapi-field-names")
    expect(ruleOfLine("aspec:ignoreX")).toBeUndefined()
    expect(ruleOfLine("aspec:ignore ")).toBeUndefined()
    expect(ruleOfLine("just a comment")).toBeUndefined()
    expect(ruleOfLine("buf:lint:ignore SERVICE_SUFFIX")).toBeUndefined()
    expect(commentRules(" A pet.\n aspec:ignore a\n buf:lint:ignore B\n aspec:ignore b\n")).toEqual(["a", "b"])
  })

  it("finds the leading comment of a line: comment lines directly above, no blank line between", () => {
    const text = [
      "// header", // 0
      "", // 1
      "// lead 1", // 2
      "//lead 2", // 3
      "message A { // trailing", // 4
      "  int32 a = 1;", // 5
      "  // detached", // 6
      "", // 7
      "  // b", // 8
      "  int32 b = 2;", // 9
      "}", // 10
    ].join("\r\n")
    expect([...leadingComments(text)]).toEqual([
      ["4:0", " lead 1\nlead 2"],
      ["9:2", " b"],
    ])
    expect([
      ...directiveComments("// aspec:ignore x\nmessage A {}\n// buf:lint:ignore Y\nmessage B {}\n// z\nmessage C {}\n"),
    ]).toEqual([["1:0", ["x"]]])
  })

  it("maps positions to the shortest element pointers, never a whole file", () => {
    const map = {
      "#/files/a.proto": at("a.proto", 0, 0),
      "#/files/a.proto/syntax": at("a.proto", 0, 0),
      "#/components/messages/a.M": at("a.proto", 2, 0),
      "#/components/messages/a.M/properties/x": at("a.proto", 3, 2),
      "#/components/messages/a.M/properties/x/type": at("a.proto", 3, 2),
      "#/components/messages/a.M~1G": at("a.proto", 3, 2),
      "#/components/messages/b.N": at("b.proto", 2, 0),
    }
    const byFile = elementsByStart(map, new Set(["a.proto"]))
    expect([...byFile.keys()]).toEqual(["a.proto"])
    expect(byFile.get("a.proto")?.get("0:0")).toEqual([["files", "a.proto", "syntax"]])
    expect(byFile.get("a.proto")?.get("3:2")).toEqual([
      ["components", "messages", "a.M", "properties", "x"],
      ["components", "messages", "a.M/G"],
    ])
    expect(pointerPath("#")).toEqual([])
  })

  it("covers what is under an element, and the declarations nested in a message", () => {
    const document = {
      components: {
        messages: { "a.M": {}, "a.M.N": {}, "a.MX": {} },
        enums: { "a.M.E": {} },
        extensions: { "a.M.ext": {} },
      },
    }
    expect(
      cascade(["components", "messages", "a.M"], ["r"], document).map((directive) => directive.path.join("/")),
    ).toEqual([
      "components/messages/a.M",
      "components/messages/a.M.N",
      "components/enums/a.M.E",
      "components/extensions/a.M.ext",
    ])
    expect(cascade(["components", "messages", "a.M"], ["r"], {})).toHaveLength(1)
    expect(cascade(["services", "a.S"], ["r"], document)).toEqual([
      { path: ["services", "a.S"], rules: ["r"], cascade: true },
    ])
    expect(cascade(["components", "enums", "a.E"], ["r"], document)).toHaveLength(1)
  })

  it("collects one directive per path with the rules of every comment that covers it", () => {
    const sourceMap = {
      "#/components/messages/a.M": { file: "a.proto", start: { line: 1, column: 0 } },
      "#/components/messages/a.M.N": { file: "a.proto", start: { line: 3, column: 2 } },
    }
    const comments = new Map([
      [
        "a.proto",
        new Map([
          ["1:0", ["a", "b"]],
          ["3:2", ["a", "d"]],
          ["9:0", ["e"]],
        ]),
      ],
    ])
    const document = { components: { messages: { "a.M": {}, "a.M.N": {} } } }
    expect(collectDirectives({ comments, sourceMap, document })).toEqual([
      { path: ["components", "messages", "a.M"], rules: ["a", "b"], cascade: true },
      { path: ["components", "messages", "a.M.N"], rules: ["a", "b", "d"], cascade: true },
    ])
    expect(collectDirectives({ comments: new Map(), sourceMap, document })).toEqual([])
  })

  it("removes `aspec:ignore` lines from descriptions and keeps every other line", () => {
    const document = {
      services: {
        "a.S": { description: "aspec:ignore x", methods: { M: { description: "Gets.\naspec:ignore y" } } },
      },
      components: {
        messages: {
          "a.M": {
            description: "First.\n\naspec:ignore a\n\nSecond.",
            properties: { f: { description: "aspec:ignore b\nField." }, g: { description: "Plain." }, h: 1 },
            oneofs: { o: { description: "\naspec:ignore c\n" } },
          },
        },
        enums: { "a.E": { description: "aspec:ignore", values: { V: { description: "V.\nbuf:lint:ignore D" } } } },
        extensions: {
          "a.x": { description: "aspec:ignore e\n\nExt." },
          "a.y": { description: "Y.\n\naspec:ignore f" },
        },
      },
    }
    stripDirectiveLines(document)
    expect(document).toEqual({
      services: { "a.S": { methods: { M: { description: "Gets." } } } },
      components: {
        messages: {
          "a.M": {
            description: "First.\n\nSecond.",
            properties: { f: { description: "Field." }, g: { description: "Plain." }, h: 1 },
            oneofs: { o: {} },
          },
        },
        enums: { "a.E": { values: { V: { description: "V.\nbuf:lint:ignore D" } } } },
        extensions: { "a.x": { description: "Ext." }, "a.y": { description: "Y." } },
      },
    })
    expect(() => stripDirectiveLines(null)).not.toThrow()
  })
})
