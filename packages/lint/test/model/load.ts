// Test support: fixture documents and a compact listing of model nodes.

import type { ModelNode } from "../../src/core/index.ts"
import { readFileSync } from "node:fs"
import type { Model } from "../../src/model/model.ts"
import { parseYaml } from "../../src/parse/index.ts"

/** A hand-written fixture document of `test/fixtures/docs` (YAML). */
export const fixture = (name: string): unknown =>
  parseYaml(readFileSync(new URL(`./fixtures/docs/${name}`, import.meta.url), "utf8"), name).data

/** The ProtoAPI document built by protoapi from `test/fixtures/protoapi/shop.proto`. */
export const protoFixture = (): unknown =>
  JSON.parse(readFileSync(new URL("./fixtures/protoapi/shop.protoapi.json", import.meta.url), "utf8"))

/** `kind scope labels pointer` of a node. */
export const line = (node: ModelNode): string =>
  `${node.kind} ${node.scope ?? "-"} ${node.canonical.join(",") || "-"} ${node.pointer()}`

/** Every node of a model as `line`s, in crawl order. */
export const listing = (model: Model): string[] => {
  const lines: string[] = []
  model.visit((node) => lines.push(line(node)))
  return lines
}

/** The node at `pointer` with `kind` and `scope` (the first one in crawl order). */
export const at = (model: Model, kind: string, pointer: string, scope: string | null = null): ModelNode => {
  const found = model.nodes(kind).find((node) => node.pointer() === pointer && node.scope === scope)
  if (found === undefined) throw new Error(`no ${kind} (${String(scope)}) at ${pointer}`)
  return found
}
