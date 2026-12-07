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
  it("reads a rule the way buf matches it: the prefix, one space, then the ID", () => {
    expect(ruleOfLine(" buf:lint:ignore SERVICE_SUFFIX")).toEqual({ buf: true, rule: "SERVICE_SUFFIX" })
    expect(ruleOfLine("buf:lint:ignore SERVICE_PASCAL_CASE, SERVICE_SUFFIX")).toEqual({
      buf: true,
      rule: "SERVICE_PASCAL_CASE",
    })
    expect(ruleOfLine("buf:lint:ignore SERVICE_PASCAL_CASEsome other comment")).toEqual({
      buf: true,
      rule: "SERVICE_PASCAL_CASE",
    })
    expect(ruleOfLine("buf:lint:ignoreSERVICE_PASCAL_CASE")).toBeUndefined()
    expect(ruleOfLine("buf:lint:ignore lower")).toBeUndefined()
    expect(ruleOfLine("fast-lint:ignore protoapi-field-names reason")).toEqual({
      buf: false,
      rule: "protoapi-field-names",
    })
    expect(ruleOfLine("fast-lint:ignore a,b")).toEqual({ buf: false, rule: "a" })
    expect(ruleOfLine("aspec:ignore protoapi-field-names")).toEqual({ buf: false, rule: "protoapi-field-names" })
    expect(commentRules(" aspec:ignore a\n fast-lint:ignore b\n")).toEqual({ buf: [], own: ["a", "b"] })
    expect(ruleOfLine("just a comment")).toBeUndefined()
    expect(commentRules(" A pet.\n buf:lint:ignore A\n fast-lint:ignore b\n")).toEqual({ buf: ["A"], own: ["b"] })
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
    expect([...directiveComments("// buf:lint:ignore X\nmessage A {}\n// x\nmessage B {}\n")]).toEqual([
      ["1:0", { buf: ["X"], own: [] }],
    ])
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

  it("cascades a message's ignores to the declarations nested in it", () => {
    const document = {
      components: {
        messages: { "a.M": {}, "a.M.N": {}, "a.MX": {} },
        enums: { "a.M.E": {} },
        extensions: { "a.M.ext": {} },
      },
    }
    expect(
      cascade(["components", "messages", "a.M"], ["R"], document).map((directive) => directive.path.join("/")),
    ).toEqual([
      "components/messages/a.M",
      "components/messages/a.M.N",
      "components/enums/a.M.E",
      "components/extensions/a.M.ext",
    ])
    expect(cascade(["components", "messages", "a.M"], ["R"], {})).toHaveLength(1)
    expect(cascade(["services", "a.S"], ["R"], document)).toEqual([
      { path: ["services", "a.S"], rules: ["R"], cascade: true },
    ])
    expect(cascade(["components", "enums", "a.E"], ["R"], document)).toHaveLength(1)
  })

  it("collects directives per path, buf ones only when allowed", () => {
    const sourceMap = {
      "#/components/messages/a.M": { file: "a.proto", start: { line: 1, column: 0 } },
      "#/components/messages/a.M.N": { file: "a.proto", start: { line: 3, column: 2 } },
    }
    const comments = new Map([
      [
        "a.proto",
        new Map([
          ["1:0", { buf: ["A", "B"], own: ["c"] }],
          ["3:2", { buf: ["A", "D"], own: [] }],
          ["9:0", { buf: [], own: ["e"] }],
        ]),
      ],
    ])
    const document = { components: { messages: { "a.M": {}, "a.M.N": {} } } }
    expect(collectDirectives({ comments, sourceMap, allowBuf: true, document })).toEqual([
      { path: ["components", "messages", "a.M"], rules: ["A", "B", "c"], cascade: true },
      { path: ["components", "messages", "a.M.N"], rules: ["A", "B", "c", "D"], cascade: true },
    ])
    expect(collectDirectives({ comments, sourceMap, allowBuf: false, document })).toEqual([
      { path: ["components", "messages", "a.M"], rules: ["c"], cascade: true },
      { path: ["components", "messages", "a.M.N"], rules: ["c"], cascade: true },
    ])
    expect(collectDirectives({ comments: new Map(), sourceMap, allowBuf: true, document })).toEqual([])
  })

  it("removes directive lines from descriptions", () => {
    const document = {
      services: {
        "a.S": { description: "buf:lint:ignore X", methods: { M: { description: "Gets.\nfast-lint:ignore y" } } },
      },
      components: {
        messages: {
          "a.M": {
            description: "First.\n\nbuf:lint:ignore A\n\nSecond.",
            properties: { f: { description: "buf:lint:ignore B\nField." }, g: { description: "Plain." }, h: 1 },
            oneofs: { o: { description: "\nbuf:lint:ignore C\n" } },
          },
        },
        enums: { "a.E": { description: "fast-lint:ignore", values: { V: { description: "V.\nbuf:lint:ignore D" } } } },
        extensions: {
          "a.x": { description: "buf:lint:ignore E\n\nExt." },
          "a.y": { description: "Y.\n\nbuf:lint:ignore F" },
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
        enums: { "a.E": { values: { V: { description: "V." } } } },
        extensions: { "a.x": { description: "Ext." }, "a.y": { description: "Y." } },
      },
    })
    expect(() => stripDirectiveLines(null)).not.toThrow()
  })
})
