import type { ModelNode } from "@fast-lint/core"
import { describe, expect, it } from "vite-plus/test"
import { async2, async3, oas3, redocly, run } from "../../../test/native-meta-support.ts"
import { operationSecurityDefined } from "./security.ts"
import { operationSecurityRequired, pathItemKey } from "./security-required.ts"
import { declaredTags } from "./operation-tags.ts"
import { parameterDescription } from "./docs.ts"
import { isServerSecurity } from "./security-schemes.ts"
import { serverVariables } from "./server-variables.ts"
import { specVersion } from "./support.ts"
import { noDuplicatedTagNames } from "./tags.ts"

const node = (kind: string, key: string | undefined, parent?: ModelNode): ModelNode =>
  ({ kind, key, parent: () => parent }) as unknown as ModelNode

describe("helpers", () => {
  it("specVersion: Redocly's versions, undefined for other documents", () => {
    expect([oas3(), async2(), async3(), { swagger: "2.0" }, {}, null].map(specVersion)).toEqual([
      "oas3_0",
      "async2",
      "async3",
      "oas2",
      undefined,
      undefined,
    ])
  })

  it("pathItemKey: the key, or its reference site's", () => {
    const paths = node("oas:Paths", undefined)
    expect(pathItemKey(node("oas:PathItem", "/a", paths))).toBe("/a")
    expect(pathItemKey(node("oas:PathItem", "X", node("oas:Reference", "/b", paths)))).toBe("/b")
    expect(pathItemKey(node("oas:PathItem", undefined))).toBe("")
    expect(pathItemKey(undefined)).toBe("")
  })

  it("isServerSecurity and declaredTags of odd inputs", () => {
    expect(isServerSecurity(node("asyncapi:SecurityRequirement", undefined))).toBe(false)
    expect([...declaredTags("x")]).toEqual([])
    const root = { tags: [{ name: "a" }] }
    expect(declaredTags(root)).toBe(declaredTags(root))
  })
})

describe("odd documents", () => {
  it("lists that are not lists", () => {
    const hooks = oas3({ "x-webhooks": { h: { parameters: {}, post: { security: {}, parameters: [{ in: "q" }] } } } })
    expect(redocly(parameterDescription, hooks)).toEqual([
      "/x-webhooks/h/post/parameters/0^ Parameter object description must be present.",
    ])
    expect(redocly(operationSecurityDefined, hooks)).toEqual([])
    const operations = { o: { action: "send", security: {} } }
    expect(run(operationSecurityDefined, async3({ operations }))).toEqual([])
  })

  it("a channel's server names that are not strings, an `enum` that is not a list", () => {
    const document = async2({ servers: {}, channels: { c: { servers: [1], publish: {} } } })
    expect(run(operationSecurityRequired, document)).toEqual([
      "/channels/c/publish^ Operation has no `security`, and not every server it uses has one.",
    ])
    const enumObject = oas3({ servers: [{ url: "{v}", variables: { v: { enum: "a", default: "b" } } }] })
    expect(redocly(serverVariables, enumObject)).toEqual([])
  })

  it("a tag object reached twice (two scopes) is one tag for Redocly", () => {
    const tag = { $ref: "#/components/tags/t" }
    const document = async3({
      channels: { c: {} },
      operations: {
        s: { action: "send", channel: { $ref: "#/channels/c" }, tags: [tag] },
        r: { action: "receive", channel: { $ref: "#/channels/c" }, tags: [tag] },
      },
      components: { tags: { t: { name: "t" } } },
    })
    expect(redocly(noDuplicatedTagNames, document)).toEqual([])
  })
})
