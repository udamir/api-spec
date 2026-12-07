import type { DocumentView, JsonPath } from "../../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { lines, lint, message, method, protoDoc } from "../proto/helpers.ts"
import {
  bufImportNoPublic,
  bufImportNoWeak,
  bufImportUsed,
  bufStablePackageNoImportUnstable,
} from "../../../src/rules/buf/imports.ts"
import { protoIndex as protoIndexOf } from "../../../src/rules/buf/model.ts"
import { ANNOTATIONS, referencesByFile } from "../../../src/rules/buf/references.ts"

const unused = (path: string, i: number, imported: string): string =>
  `files/${path}/imports/${i} → Import "${imported}" is unused.`

describe("IMPORT_USED", () => {
  it("marks imports used by field types, rpc types, extendees and options", () => {
    const doc = protoDoc({
      files: {
        "a.proto": {
          package: "a",
          imports: [
            "sub/types.proto",
            "sub/unused.proto",
            "google/protobuf/descriptor.proto",
            "opts.proto",
            "rpc.proto",
          ],
          options: { "opts.file_opt": { nested: { "opts.deep": 1 } } },
        },
        "sub/types.proto": { package: "sub" },
        "sub/unused.proto": { package: "sub" },
        "opts.proto": { package: "opts" },
        "rpc.proto": { package: "rpc" },
      },
      messages: {
        "a.M": message("a.proto", {
          list: { number: 1, type: "array", items: { $ref: "#/components/messages/sub.T" } },
          map: {
            number: 2,
            type: "object",
            propertyNames: { type: "string" },
            additionalProperties: { type: "int32" },
          },
        }),
        "sub.T": message("sub/types.proto"),
        "rpc.R": message("rpc.proto"),
      },
      extensions: {
        "a.ext": { title: "ext", file: "a.proto", extendee: "google.protobuf.FieldOptions", number: 5000 },
        "opts.file_opt": { title: "file_opt", file: "opts.proto", extendee: "google.protobuf.FileOptions", number: 1 },
      },
      services: { "a.S": { title: "S", file: "a.proto", methods: { Get: method("rpc.R", "rpc.R") } } },
    })
    expect(lines(lint(bufImportUsed, doc, { files: ["a.proto"] }))).toEqual([unused("a.proto", 1, "sub/unused.proto")])
  })

  it("follows public imports and never reports a public import", () => {
    const doc = protoDoc({
      files: {
        "a.proto": {
          package: "a",
          imports: ["fwd.proto", "pub.proto", "none.proto"],
          importFlags: { "pub.proto": "public" },
        },
        "fwd.proto": { package: "fwd", imports: ["mid.proto"], importFlags: { "mid.proto": "public" } },
        "mid.proto": {
          package: "mid",
          imports: ["fwd.proto", "t.proto"],
          importFlags: { "t.proto": "public", "fwd.proto": "public" },
        },
        "t.proto": { package: "t" },
        "pub.proto": { package: "pub" },
        "none.proto": { package: "none", imports: ["fwd.proto"], importFlags: { "fwd.proto": "public" } },
      },
      messages: {
        "a.M": message("a.proto", { t: { number: 1, $ref: "#/components/messages/t.T" } }),
        "t.T": message("t.proto"),
      },
    })
    // as buf, a name marks the first import that reaches it
    expect(lines(lint(bufImportUsed, doc, { files: ["a.proto"] }))).toEqual([unused("a.proto", 2, "none.proto")])
    const missing = protoDoc({
      files: { "a.proto": { package: "a", imports: ["x.proto"] } },
      messages: {
        "a.M": message("a.proto", { t: { number: 1, $ref: "#/components/messages/t.T" } }),
        "t.T": message("t.proto"),
      },
    })
    expect(lines(lint(bufImportUsed, missing, { files: ["a.proto"] }))).toEqual([unused("a.proto", 0, "x.proto")])
  })

  it("maps lifted and bundled options to their files", () => {
    const doc = protoDoc({
      files: {
        "a.proto": {
          package: "a",
          imports: [
            "google/api/annotations.proto",
            "google/api/field_behavior.proto",
            "google/protobuf/go_features.proto",
            "google/api/resource.proto",
            "google/type/date.proto",
            "protoc-gen-openapiv2/options/annotations.proto",
            "google/api/client.proto",
          ],
          options: { features: { "pb.go": { api_level: "API_OPAQUE" } } },
        },
      },
      messages: {
        "a.M": message(
          "a.proto",
          { id: { number: 1, type: "string", required: true } },
          {
            options: {
              "google.api.resource": { type: "x/M" },
              "google.type.thing": { "@type": "type.googleapis.com/x.Y" },
            },
          },
        ),
      },
      services: {
        "a.S": {
          title: "S",
          file: "a.proto",
          methods: { Get: method("a.M", "a.M", { http: { method: "GET", path: "/" } }) },
        },
      },
    })
    expect(lines(lint(bufImportUsed, doc))).toEqual([unused("a.proto", 6, "google/api/client.proto")])
  })

  it("tells keywords lifted from options from keywords lifted from comments by their location", () => {
    const doc = protoDoc({
      files: {
        "a.proto": {
          package: "a",
          imports: ["google/api/field_behavior.proto", "google/api/field_info.proto", "validate/validate.proto"],
        },
        "b.proto": { package: "b", imports: ["google/api/field_behavior.proto", "buf/validate/validate.proto"] },
        "c.proto": { package: "c", imports: ["validate/validate.proto"] },
      },
      messages: {
        "a.M": message("a.proto", {
          // `// Output only.` above the field, `(google.api.field_info).format = IPV4` on a repeated field
          id: { number: 1, type: "string", readOnly: true },
          ips: { number: 2, type: "array", items: { type: "string", format: "ipv4" } },
        }),
        "b.M": message("b.proto", { n: { number: 1, type: "int32", minimum: 1, immutable: true } }),
        // no location at all: lifted from an option
        "c.M": message("c.proto", { s: { number: 1, type: "string", minLength: 1 } }),
      },
    })
    const starts: Record<string, number> = {
      "components/messages/a.M/properties/id": 5,
      "components/messages/a.M/properties/id/readOnly": 4,
      "components/messages/a.M/properties/ips": 6,
      "components/messages/a.M/properties/ips/items/format": 6,
      "components/messages/b.M/properties/n": 3,
    }
    const getRangeForJsonPath = (target: JsonPath) => {
      const line = starts[target.join("/")]
      return line === undefined ? undefined : { start: { line, character: 2 }, end: { line, character: 9 } }
    }
    const context = { document: { getRangeForJsonPath } as unknown as DocumentView, path: [] }
    // b.M/n/minimum has no location: it counts as lifted from an option (protovalidate, field_behavior)
    expect(lines(lint(bufImportUsed, doc, undefined, context))).toEqual([
      unused("a.proto", 0, "google/api/field_behavior.proto"),
    ])
    // without a document every keyword counts as lifted from an option
    expect(lines(lint(bufImportUsed, doc))).toEqual([])
  })

  it("skips files without imports", () => {
    expect(lint(bufImportUsed, protoDoc({ files: { "a.proto": {} } }))).toEqual([])
  })
})

describe("referencesByFile", () => {
  it("collects names per file, annotations and Any type URLs", () => {
    const doc = protoDoc({
      files: { "a.proto": { options: { list: [{ "@type": "type.googleapis.com/x.Y" }] } } },
      messages: { "a.M": message("a.proto", {}, { extensionOptions: [{ range: [1, 2], options: { "e.x": 1 } }] }) },
      enums: { "a.E": { file: "a.proto", type: "string", values: { A: { number: 0, options: { "v.x": true } } } } },
      services: { "a.S": { title: "S", file: "a.proto", methods: { Unknown: {} } } },
    })
    expect([...referencesByFile(protoIndexOf(doc))("a.proto").names]).toEqual(["x.Y", "e.x", "v.x"])
    expect(referencesByFile(protoIndexOf(doc))("other.proto").names.size).toBe(0)
    const annotated = protoDoc({
      messages: {
        "a.M": message("a.proto", { s: { number: 1, minLength: 1 } }),
        "b.M": message("b.proto", { s: { number: 1, minLength: 1 } }),
      },
      services: { "b.S": { title: "S", file: "b.proto", methods: { Get: method("b.M", "b.M") } } },
    })
    const only = referencesByFile(protoIndexOf(annotated), new Set(["a.proto"]))
    expect(only("a.proto").names.has(ANNOTATIONS)).toBe(true)
    expect(only("a.proto").lifted.map((item) => [item.keyword, item.position])).toEqual([["minLength", ""]])
    expect(only("b.proto").names.size).toBe(0)
  })
})

describe("IMPORT_NO_PUBLIC and IMPORT_NO_WEAK", () => {
  const doc = protoDoc({
    files: { "a.proto": { imports: ["b.proto", "c.proto"], importFlags: { "b.proto": "public", "c.proto": "weak" } } },
  })

  it("reports public imports", () => {
    expect(lines(lint(bufImportNoPublic, doc))).toEqual([
      'files/a.proto/imports/0 → Import "b.proto" must not be public.',
    ])
  })

  it("does nothing for weak imports (deprecated in buf)", () => {
    expect(lint(bufImportNoWeak, doc)).toEqual([])
  })
})

describe("STABLE_PACKAGE_NO_IMPORT_UNSTABLE", () => {
  it("reports imports of unstable packages from stable ones, among linted files", () => {
    const doc = protoDoc({
      files: {
        "api/v1/a.proto": {
          package: "api.v1",
          imports: ["api/v1beta1/b.proto", "api/c.proto", "api/v2/d.proto", "dep.proto"],
        },
        "api/v1beta1/b.proto": { package: "api.v1beta1", imports: ["api/v1alpha/e.proto"] },
        "api/c.proto": { package: "api" },
        "api/v2/d.proto": { package: "api.v2" },
        "api/v1alpha/e.proto": { package: "api.v1alpha" },
        "dep.proto": { package: "dep.v1alpha" },
      },
    })
    expect(
      lines(lint(bufStablePackageNoImportUnstable, doc, { files: Object.keys(doc["files"] as object).slice(0, 5) })),
    ).toEqual([
      'files/api/v1/a.proto/imports/0 → This file is in stable package "api.v1", so it should not depend on "api/v1beta1/b.proto" from unstable package "api.v1beta1".',
    ])
  })
})
