import { describe, expect, it } from "vite-plus/test"
import { readBufWorkYaml, readBufYaml, readLintConfig } from "../../../src/parse/proto/buf-config.ts"

describe("buf.yaml", () => {
  it("reads a v1 module: one module at its directory, lint settings as written", () => {
    const text = [
      "version: v1",
      "build:",
      "  excludes: [vendor]",
      "lint:",
      "  use: [STANDARD, COMMENTS]",
      "  except: [PACKAGE_VERSION_SUFFIX]",
      "  ignore: [buf/foo, buf/bar/bar2.proto]",
      "  ignore_only:",
      "    ENUM_PASCAL_CASE: [buf/bar/bar.proto]",
      "    BASIC: buf/oops",
      "  allow_comment_ignores: true",
      "  enum_zero_value_suffix: _NONE",
      "  rpc_allow_same_request_response: true",
      "  rpc_allow_google_protobuf_empty_requests: true",
      "  rpc_allow_google_protobuf_empty_responses: false",
      "  service_suffix: API",
    ].join("\n")
    expect(readBufYaml(text, "/m/buf.yaml")).toEqual([
      {
        path: ".",
        roots: ["."],
        excludes: ["vendor"],
        lint: {
          version: "v1",
          use: ["STANDARD", "COMMENTS"],
          except: ["PACKAGE_VERSION_SUFFIX"],
          ignore: ["buf/foo", "buf/bar/bar2.proto"],
          ignoreOnly: { ENUM_PASCAL_CASE: ["buf/bar/bar.proto"], BASIC: [] },
          allowCommentIgnores: true,
          enumZeroValueSuffix: "_NONE",
          rpcAllowSameRequestResponse: true,
          rpcAllowGoogleProtobufEmptyRequests: true,
          rpcAllowGoogleProtobufEmptyResponses: false,
          serviceSuffix: "API",
        },
      },
    ])
  })

  it("reads v1beta1 roots and defaults: comment ignores off, no version means v1", () => {
    expect(readBufYaml("version: v1beta1\nbuild:\n  roots: [proto, vendor]\n", "/m/buf.yaml")).toEqual([
      { path: ".", roots: ["proto", "vendor"], excludes: [], lint: { version: "v1beta1", allowCommentIgnores: false } },
    ])
    expect(readBufYaml("version: v1beta1\n", "/m/buf.yaml")[0]?.roots).toEqual(["."])
    expect(readBufYaml("lint: {use: [1, MINIMAL]}", "/m/buf.yaml")[0]?.lint).toEqual({
      version: "v1",
      use: ["MINIMAL"],
      allowCommentIgnores: false,
    })
    expect(readBufYaml("- not a map", "/m/buf.yaml")[0]?.lint).toEqual({ version: "v1", allowCommentIgnores: false })
  })

  it("reads v2 modules with paths made relative to each module and the top-level lint as their default", () => {
    const text = [
      "version: v2",
      "modules:",
      "  - path: proto/a",
      "    excludes: [proto/a/vendor]",
      "    lint:",
      "      ignore: [proto/a/x.proto, proto/a, other/y.proto]",
      "      ignore_only: {FIELD_LOWER_SNAKE_CASE: [proto/a/z]}",
      "      disallow_comment_ignores: true",
      "  - path: proto/b",
      "  - not a module",
      "lint:",
      "  use: [BASIC]",
    ].join("\n")
    expect(readBufYaml(text, "/w/buf.yaml")).toEqual([
      {
        path: "proto/a",
        roots: ["."],
        excludes: ["vendor"],
        lint: {
          version: "v2",
          ignore: ["x.proto", ".", "other/y.proto"],
          ignoreOnly: { FIELD_LOWER_SNAKE_CASE: ["z"] },
          allowCommentIgnores: false,
        },
      },
      {
        path: "proto/b",
        roots: ["."],
        excludes: [],
        lint: { version: "v2", use: ["BASIC"], allowCommentIgnores: true },
      },
    ])
    expect(readBufYaml("version: v2\nlint:\n  ignore: [a.proto]\n", "/w/buf.yaml")).toEqual([
      {
        path: ".",
        roots: ["."],
        excludes: [],
        lint: { version: "v2", ignore: ["a.proto"], allowCommentIgnores: true },
      },
    ])
  })

  it("reads buf.work.yaml directories and a lint section without a file", () => {
    expect(readBufWorkYaml("version: v1\ndirectories: [proto, vendor/proto]\n", "/w/buf.work.yaml")).toEqual([
      "proto",
      "vendor/proto",
    ])
    expect(readBufWorkYaml("version: v1\n", "/w/buf.work.yaml")).toEqual([])
    expect(readLintConfig(undefined, "v2")).toEqual({ version: "v2", allowCommentIgnores: true })
  })
})
