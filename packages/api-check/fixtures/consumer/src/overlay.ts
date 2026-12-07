// A third-party format: OpenAPI Overlay documents as a kind-tree provider (design chapter 16 §16.3.6). The provider
// gives the version, revision and root of a tree; the engine derives the rest.

import { defineKinds, type KindTree } from "@api-spec/lint/kinds"

const tree: KindTree = {
  version: "overlay1",
  revision: 1,
  root: {
    kind: "ovl:Document",
    labels: ["Api"],
    props: { name: "infoTitle" },
    "/actions": { kind: "", "/*": { kind: "ovl:Action", labels: ["Operation"], props: { name: "member" } } },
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
