import {
  defineRule,
  type JsonPath,
  type NodeView,
  type RuleContext,
  type RuleDefinition,
} from "../../../../../src/core/index.ts"
import { Sink, runTree, treeRule } from "../../../../../src/engine/tree/index.ts"
import { builtinTree } from "../../../../../src/kinds/index.ts"
import { detectFormats, treeKey } from "../../../../../src/model/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { openapi } from "../../../native-api-support.ts"
import { withXWebhooks, xWebhooksModel } from "../../../../../src/rules/native/api/tree/x-webhooks.ts"

const pointer = (path: JsonPath): string => path.map((segment) => `/${String(segment)}`).join("")

/** The reports of a tree rule on a document, as `pointer message [from pointer] [related pointers]` lines. */
const run = (def: RuleDefinition, data: unknown): string[] => {
  const sink = new Sink()
  const tree = builtinTree(treeKey(detectFormats(data)))
  runTree({ rules: [treeRule(def)], tree, root: data, sink, sinkTree: "model-raw" })
  return sink.results.map(({ path, message, extras }) =>
    [
      pointer(path),
      message,
      ...(extras?.from === undefined ? [] : [`from ${pointer(extras.from.path)}`]),
      ...(extras?.related ?? []).map((place) => `related ${pointer(place.path)}`),
    ].join(" "),
  )
}

const doc = openapi("3.0.3", {
  paths: { "/a": { get: { parameters: [{ $ref: "#/components/parameters/P" }] } } },
  "x-webhooks": {
    hook: { post: { parameters: [{ $ref: "#/components/parameters/P" }, { name: "q", in: "query" }] } },
    other: { put: { parameters: [{ $ref: "#/components/parameters/Q" }] } },
  },
  components: { parameters: { P: { name: "p", in: "query" }, Q: { name: "q2", in: "header" } } },
})

const reportKey = (node: NodeView, ctx: RuleContext): void => ctx.report({ message: String(node.key) })

/** Describes a visited node: what the replay's node view and its parents show. */
const describeNode = (node: NodeView): string => {
  const parent = node.parent()
  const operation = node.parent("oas:Operation")
  return [
    node.kind,
    String(node.key),
    node.labels.join(","),
    String(node.scope),
    node.family,
    node.version,
    pointer(node.writtenPath),
    String(node.followed),
    String(node.ref() === undefined),
    String(node.prop("name")),
    Array.isArray(node.container) ? "list" : typeof node.container,
    `${String(parent?.kind)}:${String(parent?.reference)}:${String(parent?.labels.length)}:${String(parent?.key)}`,
    `${String(operation?.kind)}:${String(operation?.value === undefined)}:${pointer(operation?.path ?? [])}`,
    String(node.parent("oas:Nothing") === undefined),
  ].join(" ")
}

describe("the x-webhooks facet of the tree ports", () => {
  it("replays the kind visitors on OpenAPI 3.0 x-webhooks, each object once, reporting at the document's paths", () => {
    const seen: string[] = []
    const visit = (node: NodeView, ctx: RuleContext): void => {
      seen.push(describeNode(node))
      ctx.report({
        message: `${String(node.prop("name"))} ${ctx.profile} ${String(ctx.options["o"])} ${ctx.message("m")}`,
        path: ["name"],
        from: "site",
        related: [{ path: ["in"] }, { at: ["paths"] }],
      })
      ctx.report({ message: "own", from: { path: ["in"] } })
      expect(ctx.sourceDocument("x")).toBeUndefined()
    }
    const port = withXWebhooks(defineRule({ id: "p", severity: "warn", kinds: ["oas:Parameter"], visit }))
    const lines = run(port, doc)
    expect(lines).toEqual([
      "/components/parameters/P/name p native undefined m from /paths//a/get/parameters/0 related /components/parameters/P/in related /paths",
      "/components/parameters/P own from /components/parameters/P/in",
      "/components/parameters/Q/name q2 native undefined m related /components/parameters/Q/in related /paths",
      "/components/parameters/Q own from /components/parameters/Q/in",
      "/x-webhooks/hook/post/parameters/1/name q native undefined m related /x-webhooks/hook/post/parameters/1/in related /paths",
      "/x-webhooks/hook/post/parameters/1 own from /x-webhooks/hook/post/parameters/1/in",
    ])
    expect(seen[2]).toBe(
      "oas:Parameter 1 Input response openapi oas3_1 /webhooks/hook/post/parameters/1 false true q list oas:Operation:false:1:post oas:Operation:false:/webhooks/hook/post true",
    )
  })

  it("replays every node of a port that does not check objects once, with `when`, per-kind visitors and finalize", () => {
    const reports: string[] = []
    const port = withXWebhooks({
      id: "p",
      severity: "warn",
      once: false,
      kinds: {
        "oas:Parameter": (node, ctx) => ctx.report({ message: `parameter ${String(node.followed)}`, from: "site" }),
        Operation: (_node, ctx) => ctx.report({ message: "operation" }),
      },
      when: (node) => node.key !== "put",
      paths: { openapi: { visit: (node) => void reports.push(typeof node.value) } },
      finalize: (ctx) => ctx.report({ message: "finalized" }),
    })
    expect(run(port, doc)).toEqual([
      "/paths//a/get operation",
      "/components/parameters/P parameter true from /paths//a/get/parameters/0",
      "/components/parameters/Q parameter false",
      "/x-webhooks/hook/post operation",
      "/components/parameters/P parameter true from /x-webhooks/hook/post/parameters/0",
      "/x-webhooks/hook/post/parameters/1 parameter false",
      "/components/parameters/Q parameter true from /x-webhooks/other/put/parameters/0",
      " finalized",
    ])
    expect(reports).toEqual(["object"])
  })

  it("does nothing more without x-webhooks, or for a port without kind visitors", () => {
    const visit = reportKey
    const port = withXWebhooks(defineRule({ id: "p", severity: "warn", kinds: ["oas:Operation"], visit }))
    expect(run(port, openapi("3.0.3", { paths: { "/a": { get: {} } } }))).toEqual(["/paths//a/get get"])
    const paths = withXWebhooks(defineRule({ id: "p", severity: "warn", paths: { openapi: { "/info": { visit } } } }))
    expect(run(paths, doc)).toEqual(["/info info"])
    const listOnly = withXWebhooks(defineRule({ id: "p", severity: "warn", kinds: ["oas:Operation"] }))
    expect(run(listOnly, doc)).toEqual([])
    const byKind = withXWebhooks(defineRule({ id: "p", severity: "warn", kinds: { "oas:Operation": visit } }))
    expect(run(byKind, doc)).toEqual(["/paths//a/get get", "/x-webhooks/hook/post post", "/x-webhooks/other/put put"])
  })

  it("builds the webhooks' model once per bundle, none without `x-webhooks` or outside 3.0", () => {
    expect(xWebhooksModel(doc)).toBe(xWebhooksModel(doc))
    expect(xWebhooksModel(openapi("3.1.0", { "x-webhooks": {} }))).toBeUndefined()
    expect(xWebhooksModel(openapi("3.0.3"))).toBeUndefined()
    expect(xWebhooksModel("text")).toBeUndefined()
  })
})
