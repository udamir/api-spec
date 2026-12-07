# `@api-spec/lint/kinds`: kind-tree providers for third-party formats

Teach the linter a format it does not know (OpenAPI Overlay, a company's own description format): a **kind-tree provider** detects the format's documents, names their version and gives a kind tree per version; tree rules ([rule](rule.md)) then run on those documents with their kinds, labels, family and versions. **Frozen** from 1.0 ([stability](stability.md)). The entry exports two values and ten types: `defineKinds`, `registerKinds`; `KindsProvider`, `KindTree`, `KindNode`, `KindMeta`, `KindProps`, `NameSource`, `TypeSource`, `RequiredSource`, `ScopeOp`, and `Family` (the same declaration `@api-spec/lint/rule` exports).

The built-in kind trees (OpenAPI, AsyncAPI, Arazzo, ProtoAPI, GraphAPI) are not part of this API: their content is versioned by `revision`, their kind and label names are permanent identifiers, and the tree objects and lookup functions stay internal.

## A provider

```ts
// overlay.ts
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
```

Rules for the format are ordinary tree rules: kinds with the provider's prefix, `families: ["overlay"]`, path trees under `paths.overlay`, and canonical labels the tree gives (`Operation` above):

```ts
// overlay-rules.ts
import { defineRule } from "@api-spec/lint/rule"

export const actionNames = defineRule({
  id: "overlay-action-names",
  severity: "warn",
  kinds: ["ovl:Action"],
  visit(node, ctx) {
    if (node.prop("name") === undefined) ctx.report({ message: `${node.kind} of ${node.family} ${node.version} has no name` })
  },
})

export const removeTargets = defineRule({
  id: "overlay-remove-targets",
  severity: "error",
  families: ["overlay"],
  paths: {
    overlay: {
      "/actions": {
        "/*": {
          "/remove": {
            visit(node, ctx) {
              if (node.value === true) ctx.report({ message: "An action removes a node" })
            },
          },
        },
      },
    },
  },
})

export default [actionNames, removeTargets]
```

```yaml
# overlay/aspec-lint.yaml
rules:
  overlay-action-names: { module: ../overlay-rules.ts }
  overlay-remove-targets: { module: ../overlay-rules.ts }
```

The host registers the provider, then lints:

```ts
// main.ts
import { lint } from "@api-spec/lint"
import { registerKinds } from "@api-spec/lint/kinds"
import { overlay } from "./overlay.ts"

registerKinds(overlay)
const results = await lint("overlay.yaml", { ruleset: "overlay/aspec-lint.yaml" })
```

This is the consumer fixture of the compatibility suite (`packages/api-check/fixtures/consumer`), run from the packed tarballs on every check.

## `defineKinds(provider)`

```ts
const defineKinds: (provider: KindsProvider) => KindsProvider
```

Checks the provider's shape and returns it as given (a typed identity for provider modules): `family` and `prefix` must be names (a letter, then letters, digits or `-`), `detect`, `versionOf` and `tree` must be functions; otherwise it throws a `TypeError`.

## `registerKinds(provider)`

```ts
const registerKinds: (provider: KindsProvider) => void
```

Registers a provider for the rest of the process (after the checks of `defineKinds`). It throws when the family or the prefix is taken:

| Taken by | Families | Prefixes |
|---|---|---|
| the built-in trees and format detection | `openapi`, `asyncapi`, `arazzo`, `protoapi`, `graphapi`, `json-schema`, `unknown` | `oas`, `asyncapi`, `arazzo`, `proto`, `gql`, `schema`, `unknown` |
| an earlier registered provider | its family | its prefix |

Registration is per process and programmatic: call it before `lint` in the process that lints. Providers are not passed to the worker processes of `Linter.lintFiles` (`workers` above 1), so lint documents of a registered format with `workers: 1` (the default). In 1.0 there is no `aspec-lint.yaml` key that loads a provider module, so the `aspec lint` command line knows only the built-in formats ([stability](stability.md#after-10)).

## Lookup: which tree walks a document

1. Format detection runs first. A document of a built-in family (OpenAPI 2.0–3.2, AsyncAPI 2.x/3.x, Arazzo 1.x, protobuf, GraphQL schemas) is always walked with the built-in tree of its own detected version: **built-in families win**.
2. A document of no built-in tree (no known family, or a JSON Schema document) is offered to the registered providers **in registration order**; the **first whose `detect` returns true decides**. Its `versionOf(root)` gives the version; `undefined` (a version the provider does not know) means no tree, and the later providers are not asked.
3. The provider's `tree(version)` is called **once per provider and version** in the process; `undefined` means no tree.
4. Such a document is recognized (no `unrecognized-format` warning) only when some rule of the run is written for the provider's family: its `families` include it, its `paths` have a tree for it, or a kind target carries the provider's prefix. A ruleset without such a rule (the built-in presets, Spectral rulesets) keeps Spectral's `unrecognized-format` warning for the document, and Spectral rules never run on it.

Every document is walked with the kind tree of its own detected format and version, so `node.version` is the document's version (`oas3_0` on an OpenAPI 3.0 document), whatever formats the ruleset declares.

## What the engine derives

A provider gives only `{ version, revision, root }`. From the provider and the tree, once per provider and version, the engine derives:

| Derived | Value |
|---|---|
| the tree's id | `<family>@<version>` (`overlay@overlay1`) |
| family and prefix | the provider's |
| the kind index | every kind of the tree and the labels it can carry (what kind targets and labels resolve against) |

Every kind of the tree must carry the provider's prefix (`ovl:Action`); a tree with another kind fails when it is derived, at the first document of that version, with an error naming the kind.

## The provider contract

`KindsProvider` is implemented by users. **Extension point** (user-implemented input: new optional members and new accepted values are minor; a new required member is a major change).

| Member | Contract |
|---|---|
| `family: Family` | the family rules select the format by (`families`, `paths`); not a built-in one or another provider's |
| `prefix: string` | the prefix of its kinds (`ovl` for `ovl:Action`); not a built-in one or another provider's |
| `detect(root)` | cheap detection on the parsed root; a document of a built-in family never reaches it |
| `versionOf(root)` | the version of a detected document, as rules name it in `versions` and `node.version`; undefined for a version the provider does not know (no walk) |
| `tree(version)` | the `KindTree` of a version; undefined for a version the provider does not know. Called once per version and process, so it may build the tree lazily |

`KindTree` (**Extension point**, user-implemented input: new optional members are minor):

| Member | Contract |
|---|---|
| `version` | the version as rules name it (`overlay1`) |
| `revision` | the version of the tree's content: bump it when a position, kind, label, scope or property source changes |
| `root` | the `KindNode` of the document |

## Kind nodes

A `KindNode` is a json-crawl rule tree: members whose key starts with `/` are positions (`"/name"`, `"/prefix*"`, `"/*"`), the others are meta (`KindMeta`). Resolution of a child is **exact-wins, not merged** (unlike a rule's path tree): the exact key, else the longest prefix key (string keys only), else `"/*"`; a position mapped to `undefined` (`"/x-*": undefined` next to `"/*"`) has nothing below it. Keys are escaped as JSON pointer tokens (`"/~1pets"` is the key `/pets`).

Meta fields (`KindMeta`; every member optional). **Extension point** (user-implemented input: new optional members are minor):

| Member | Default | Meaning |
|---|---|---|
| `kind` | none | the format kind of the position, prefixed (`ovl:Action`); `""` or absent for a structural map or list |
| `labels` | none | canonical labels (`Api`, `Operation`, `Input`, `Output`, `Type`, `Field`, `Enum`, `EnumValue`, `Server`, `SecurityScheme`, `Example`, `Service`) and vendor labels in a namespace (`redocly:…`): universal rules that target a label run on the position |
| `refLabels` | none | labels of a `$ref` written at this position: the role of the position (`Field`, `Output`) |
| `scope` | `"inherit"` | how the position changes the request/response scope (`ScopeOp`, below) |
| `scopeFree` | `false` | no position below changes the scope (schemas): the callback inversion is dropped |
| `deref` | `true` | `$ref` objects here are references the walk follows |
| `refSiblings` | `false` | a `$ref` next to other members is an applicator (JSON Schema 2019-09+): followed before the children |
| `primitive` | `false` | primitive values are nodes (enum values, examples) |
| `select` | none | `(value, container) => KindNode \| undefined`: a value-dependent position; must be deterministic (memoized per picked position) |
| `onArray` | none | the position used when the value is an array (draft 4–7 `items: [...]`) |
| `base` | none | the position of a reference target outside every known position (this one without its position labels) |
| `props` | none | where the canonical properties read (`KindProps`, below) |
| `pathKey` | `false` | the position's key is the URL path of its operations (`node.prop("path")`) |

`KindProps` (**Extension point**, user-implemented input: new optional members and new sources are minor): where `node.prop(...)` reads; an absent member means the kind has no such property (`prop` returns `undefined`).

| Member | Values | Meaning |
|---|---|---|
| `name` | `NameSource`: `key` (its key in the parent), `member` (its `name` member), `infoTitle` (`info.title`; `description` and `version` then read `info` too), `value` (the value itself, a string), `none` | `node.prop("name")` |
| `type` | `TypeSource`: `schema` (the JSON Schema `type`, `enum`, `properties`, `items` of the value), `enum` (always `enum`), `literal` (the JSON type of a primitive value), `none` | `node.prop("type")` |
| `required` | `RequiredSource`: `member` (a `required: true` member), `parentList` (the key is in the parent's `required` list), `none` | `node.prop("required")` |
| `deprecated` | `boolean` | the kind has a `deprecated: true` flag (`node.prop("deprecated")`) |

`ScopeOp` (**Extension point**, user-implemented input: a new operation is minor):

| Value | The position |
|---|---|
| `inherit` | keeps the scope |
| `input`, `output` | enters the request or response side (swapped inside callbacks and webhooks) |
| `none` | leaves both sides |
| `invert` | leaves both and toggles the swap (callbacks, webhooks) |
| `flip` | swaps request and response (AsyncAPI replies) |
| `action` | enters the side the value's `action` names (`receive`: request, `send`: response; AsyncAPI 3 operations) |

The built-in trees use a superset of these types (built-in property sources such as protobuf titles, labels decided per value); that superset is internal and the type tests keep it out of this entry.

## Identifiers

Built-in families (`openapi`, `asyncapi`, `arazzo`, `graphapi`, `protoapi`), kind names (`oas:Operation`, …), canonical labels and catalog version names (`oas2`, `oas3_0`, `oas3_1`, `oas3_2`, `async2`, `async3`, `arazzo1`, `graphapi`, `protoapi`) are permanent: a rename keeps the old name as an alias for at least one major version. New kinds, labels, families and versions are minor ([stability](stability.md)). A provider's own names are the provider's: keep them stable for its rules.
