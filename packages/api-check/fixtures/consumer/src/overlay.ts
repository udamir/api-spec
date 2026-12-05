// A third-party format: OpenAPI Overlay documents as a kind-tree provider (design chapter 16 §16.3.6).

import { defineKinds, type KindTree } from "@aspec/lint/kinds"

const tree: KindTree = {
  id: "overlay@1.0",
  family: "overlay",
  version: "overlay1",
  prefix: "ovl",
  revision: 1,
  kinds: new Map([["ovl:Document", ["Api"]], ["ovl:Action", []]]),
  root: {
    kind: "ovl:Document",
    labels: ["Api"],
    props: { name: "infoTitle" },
    "/actions": { kind: "", "/*": { kind: "ovl:Action", props: { name: "member" } } },
  },
}

const isOverlay = (root: unknown): root is { readonly overlay: string } =>
  typeof root === "object" && root !== null && typeof (root as { overlay?: unknown }).overlay === "string"

export const overlay = defineKinds({
  family: "overlay",
  prefix: "ovl",
  detect: isOverlay,
  versionOf: (root) => (isOverlay(root) && root.overlay.startsWith("1.") ? "overlay1" : undefined),
  tree: (version) => (version === "overlay1" ? tree : undefined),
})
