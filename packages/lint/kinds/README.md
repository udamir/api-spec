# @api-spec/lint-kinds

The kind trees of aspec lint (design chapter 16 §16.3, called "structure trees" there): what each position of an API document is. One tree per API type and version, in json-crawl's rule syntax: path keys (`"/paths"`, `"/*"`, `"/x-*"`) are positions, the other members are meta (kind, labels, scope, `$ref` handling, canonical property sources). Private workspace package, bundled into `@api-spec/lint`; its only public part is the provider contract, re-exported by `@api-spec/lint/kinds`. It depends on no other lint package (checked by `pnpm check:arch`), so it can be extracted into a package of its own when a second tool adopts the trees (TR-44).

## One source

The kind-tree builders (`rules.ts`: the `KindRule` builder DSL; `tree-schema.ts`, `tree-openapi.ts`, `tree-asyncapi.ts`, `tree-arazzo.ts`, `tree-protoapi.ts`, moved here from `@api-spec/lint-model`) are the single source of the built-in trees: the tree engine walks the `TreeNode`s emitted from them (`emitKinds`), the model library (on demand since stage T7: helpers and the embed API) crawls their `KindRule`s (`kindRuleFor(key)`). `scripts/check-walk.ts` (in `pnpm verify`) checks the walk's (kind, labels, path, scope) node digest per corpus document against `scripts/walk-digests.json`, written where the walk and the model crawl last met the same nodes in the same order (c56a94f), so any change to a tree is a reviewed diff. The GraphAPI tree (gqlapi 0.6 documents) is written by hand (`graphapi.ts`); it has no model crawl.

## Format

The provider contract (`types.ts`, published by `@api-spec/lint/kinds`) has every meta member below except `dynamicLabels`, and the generic property sources: `name` `none`, `key`, `member`, `infoTitle`, `value`; `type` `none`, `schema`, `enum`, `literal`; `required` `none`, `parentList`, `member`. The built-in trees use the internal superset (`internal-types.ts`: `TreeNode`, `TreeMeta`, `TreeProps`), which adds `dynamicLabels` and the built-in formats' sources (`operationId`, `workflowId`, `stepId`, `message`, `protoTitle`; `parameter`, `message`, `protoField`, `protoMethodMessage`; `proto`). A provider's `KindNode` is a `TreeNode`.

| Meta | Meaning |
|---|---|
| `kind` | format kind (`oas:Operation`, `asyncapi:Message`, `arazzo:Step`, `gql:Field`, `proto:Method`); `""` for a structural map or list |
| `labels` | canonical labels (`Api`, `Service`, `Operation`, `Input`, `Output`, `Type`, `Field`, `Enum`, `EnumValue`, `Server`, `SecurityScheme`, `Example`) |
| `dynamicLabels` | `enumLike` (`Enum` when the value has an `enum` array), `ioByScope` (`Input`/`Output` by scope), `tagService` (`Service` when tags are services) |
| `refLabels` | labels of a `$ref` written at the position (its role: `Field`, `Output`) |
| `scope`, `scopeFree` | scope operation (`inherit`, `input`, `output`, `none`, `invert`, `flip`, `action`); no scope change below (schemas) |
| `deref`, `refSiblings` | `$ref` objects are followed references (default true); `$ref` with siblings is an applicator (JSON Schema 2019-09+) |
| `primitive` | primitive values are nodes |
| `select`, `onArray` | value-dependent position (picks the position of the value from the value and its container); the position of an array value |
| `base` | the position without position labels, for a reference target outside every known position |
| `props`, `pathKey` | canonical property sources (`name`, `type`, `required`, `deprecated`); the key is the URL path of its operations |

Resolution is **exact-wins**: a child resolves to the exact key, else the longest prefix key (string keys only), else `"/*"`; an array item to `"/*"`; `"/x-*": undefined` maps extension keys to nothing below a `"/*"` map. (Rule trees, in contrast, merge: `@api-spec/lint-engine`.)

## Exports

| Export | Semantics |
|---|---|
| `builtinTree(key)` | the `EngineTree` of a tree key (`openapi 2.0`, `openapi 3.0`–`3.2`, `asyncapi 2.0`–`2.6`, `asyncapi 3.0`–`3.1`, `arazzo 1.0`–`1.1`, `protoapi 0`; a key naming a later minor, `openapi 3`, `asyncapi 2`, `arazzo 1`, shares the newest tree), built once per process; undefined for JSON Schema and unknown families |
| `graphapiKinds()` | the GraphAPI tree |
| `EngineTree` | a tree as the engine walks it: `id` (`openapi@3.1`), `family`, `version` (catalog name: `oas3_1`, `async2`, `arazzo1`, `graphapi`, `protoapi`), `prefix`, `root`, `kinds` (every kind with the labels it can carry, reference kinds included), `revision` (`BUILTIN_REVISION`; part of cache keys when trees change) |
| `defineKinds(provider)`, `registerKinds(provider)`, `registeredTree(root)`, `clearKinds()` | the provider contract (`KindsProvider`: `family` (a `Family`), `prefix`, `detect`, `versionOf`, `tree(version)` returning a `KindTree`: `version`, `revision`, `root`): `defineKinds` checks the names and methods; `registerKinds` rejects a built-in family (`json-schema` and `unknown` included), a built-in prefix or another provider's; `registeredTree` gives the tree of a document of no built-in tree: the first registered provider (registration order) that detects it decides, its `tree` called once per version and process, and the engine's members derived (`id` `<family>@<version>`, `family`, `prefix`, `kinds` by `kindsOf`; a kind without the provider's prefix is an error) |
| `Scope`, `Family` | the request/response side of a node and the open set of API families, declared here once: `@api-spec/lint-core` re-exports them, so `@api-spec/lint/rule` and `@api-spec/lint/kinds` publish the same declarations |
| `childPosition(node, key)`, `settlePosition(node, value, container)`, `positionAt(tree, root, path)` | reading a tree: exact-wins child resolution, `select` then `onArray`, the position of a written path (the model's `positionalRule`) |
| `toCrawlRules(tree, fields)` | the tree as a json-crawl rule tree with `fields(position)` attached to every position; exact-wins kept by function rules (json-crawl's rule context has no container, so a `select` reading the container sees `undefined`) |
| `canonicalProperty(ctx, node, name)`, `schemaType`, `protoFieldType`, `packageVersion` | canonical properties (`name`, `description`, `deprecated`, `required`, `type`, `rawType`, `version`, `path`, `method`, `direction`, `streaming`) of a `PropertyNode` (the model's nodes and the tree walk's frames) |
| `kindRuleFor(key)`, `KindRule`, `rule`, `variant`, `extend`, `mapOf`, `listOf`, `SCOPE_OP`, `KIND_PREFIX`, `referenceKind`, `openapi2Tree`, `openapi3Tree`, `isJsonSchemaFormat` | the builder DSL and builders (for `@api-spec/lint-model`) |
| `emitKinds(rule)`, `kindsOf(root, prefix)` | a builder rule as a kind node (once per rule object); the kinds map of a tree |
