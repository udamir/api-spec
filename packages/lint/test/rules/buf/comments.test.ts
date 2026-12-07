import { describe, expect, it } from "vite-plus/test"
import { lines, lint, message, method, protoDoc } from "../proto/helpers.ts"
import {
  bufCommentEnum,
  bufCommentEnumValue,
  bufCommentField,
  bufCommentMessage,
  bufCommentOneof,
  bufCommentRpc,
  bufCommentService,
  validComment,
} from "../../../src/rules/buf/comments.ts"

const doc = protoDoc({
  files: { "a.proto": {} },
  services: {
    "a.S": {
      title: "S",
      file: "a.proto",
      methods: { Get: method("a.M", "a.M"), Put: method("a.M", "a.M", { description: "Put." }) },
    },
    "a.T": { title: "T", file: "a.proto", description: "A service.", methods: {} },
  },
  messages: {
    "a.M": message(
      "a.proto",
      {
        id: { number: 1, description: "Id." },
        name: { number: 2 },
        g: { number: 3, $ref: "#/components/messages/a.M.G", delimited: true },
      },
      { title: "M", description: "  \n", oneofs: { kind: {}, other: { description: "Other." } } },
    ),
    "a.M.G": message("a.proto", {}, { title: "G", description: "A group." }),
  },
  enums: {
    "a.E": {
      file: "a.proto",
      title: "E",
      type: "string",
      values: { A: { number: 0 }, B: { number: 1, description: "B." } },
    },
  },
})

describe("COMMENT rules", () => {
  it.each([
    [bufCommentService, ['services/a.S → Service "S" should have a non-empty comment for documentation.']],
    [bufCommentRpc, ['services/a.S/methods/Get → RPC "Get" should have a non-empty comment for documentation.']],
    [bufCommentMessage, ['components/messages/a.M → Message "M" should have a non-empty comment for documentation.']],
    [
      bufCommentField,
      ['components/messages/a.M/properties/name → Field "name" should have a non-empty comment for documentation.'],
    ],
    [
      bufCommentOneof,
      ['components/messages/a.M/oneofs/kind → Oneof "kind" should have a non-empty comment for documentation.'],
    ],
    [bufCommentEnum, ['components/enums/a.E → Enum "E" should have a non-empty comment for documentation.']],
    [
      bufCommentEnumValue,
      ['components/enums/a.E/values/A → Enum value "A" should have a non-empty comment for documentation.'],
    ],
  ])("%#", (fn, expected) => {
    expect(lines(lint(fn, doc))).toEqual(expected)
  })

  it("does not count excluded lines", () => {
    expect(validComment(["buf:lint:ignore"], "buf:lint:ignore X\n  ")).toBe(false)
    expect(validComment(["buf:lint:ignore"], "buf:lint:ignore X\nText")).toBe(true)
    expect(validComment([], "Text")).toBe(false)
    expect(lint(bufCommentService, doc, { commentExcludes: ["A "] }).map((r) => r.path)).toEqual([
      ["services", "a.S"],
      ["services", "a.T"],
    ])
  })
})
