# `@api-spec/lint/rule`: the tree-rule API

Write lint rules in TypeScript or JavaScript: `defineRule`, the rule definition, the node view a visitor gets, the rule context, and the report contract (how a report becomes a result). **Frozen** from 1.0: removing or changing anything on this page needs a major version ([stability](stability.md)). The entry exports one value and 26 types: `defineRule`; `RuleDefinition`, `RuleContext`, `NodeView`, `ParentView`, `RefView`, `Report`, `ReportPlace`, `RuleLocations`, `FileLocation`, `ExamplesOptions`, `Visitor`, `NodeFilter`, `PathTree`, `PathNode`, `Messages`, `Options`, `Follow`, `Family`, `Scope`, `Profile`, `Severity`, `JsonPath`, `Segment`, `Range`, `Position`, `Suggestion`.

The result types a report becomes (`LintResult`, `Result`, `RelatedLocation`, the numeric `SeverityNumber`) belong to the library entries ([library](library.md)), not to this one. The kind trees rules run on are described in [kinds](kinds.md); the built-in kinds, canonical labels and canonical properties in the [model README](../../model/README.md) ("Canonical kinds", "Canonical properties").

Extension points are marked with one of the markers of [stability](stability.md#extension-points).

## Contents

- [A rule module](#a-rule-module)
- [`defineRule`](#definerule)
- [Rule fields](#rule-fields)
- [Targets: kinds, paths, `$ref` sites](#targets-kinds-paths-ref-sites)
- [The node view](#the-node-view)
- [Path spaces](#path-spaces)
- [The rule context](#the-rule-context)
- [Collectors, `scope` and `finalize`](#collectors-scope-and-finalize)
- [Order guarantees](#order-guarantees)
- [Reports and how they become results](#reports-and-how-they-become-results)
- [Location opt-ins (`locations`)](#location-opt-ins-locations)
- [Messages](#messages)
- [Failures](#failures)
- [Types](#types)

## A rule module

A rule module exports its definitions (a default export of one definition or a list of them). `aspec-lint.yaml` enables each rule by its `id` and names the module:

```yaml
# aspec-lint.yaml
extends: [aspec:recommended]
rules:
  operation-summary-length: { module: ./rules/operations.ts, options: { max: 60 } }
  operation-id-unique: { module: ./rules/operations.ts, severity: warn }
  server-url-not-empty: { module: ./rules/operations.ts }
  step-ids-unique: { module: ./rules/operations.ts }
```

```ts
// rules/operations.ts
import { defineRule, type JsonPath } from "@api-spec/lint/rule"

// a kind rule with options and messages
export const summaryLength = defineRule({
  id: "operation-summary-length",
  severity: "warn",
  description: "Operation summaries stay short.",
  kinds: ["Operation"],
  options: { defaults: { max: 80 } },
  visit(node, ctx) {
    const summary = (node.value as { readonly summary?: unknown }).summary
    if (typeof summary === "string" && summary.length > ctx.options.max)
      ctx.report({ message: ctx.message("long", { max: ctx.options.max }), path: ["summary"] })
  },
  messages: { long: { native: "Summary is longer than {max} characters" } },
})

// a collector: state per document, reports after the walk, with a related location
export const uniqueOperationIds = defineRule({
  id: "operation-id-unique",
  severity: "error",
  kinds: ["Operation"],
  locations: { related: true },
  create: () => new Map<string, JsonPath[]>(),
  visit(node, ctx) {
    const id = node.prop("name")
    if (typeof id !== "string") return
    const paths = ctx.state.get(id) ?? []
    paths.push([...node.writtenPath, "operationId"])
    ctx.state.set(id, paths)
  },
  finalize(ctx) {
    for (const [id, [first, ...others]] of ctx.state) {
      if (first === undefined) continue
      for (const at of others)
        ctx.report({ at, message: ctx.message("duplicate", { id }), related: [{ at: first, message: "First used here" }] })
    }
  },
  messages: { duplicate: { native: 'Operation ID "{id}" is not unique' } },
})

// a path rule for one family
export const serverUrls = defineRule({
  id: "server-url-not-empty",
  severity: "info",
  paths: {
    openapi: {
      "/servers": {
        "/*": {
          "/url": {
            visit(node, ctx) {
              if (node.value === "") ctx.report({ message: "Server URL is empty" })
            },
          },
        },
      },
    },
  },
})

// a scoped collector: one state per Arazzo workflow
export const stepIds = defineRule({
  id: "step-ids-unique",
  severity: "error",
  families: ["arazzo"],
  kinds: ["arazzo:Step"],
  scope: "arazzo:Workflow",
  create: () => new Set<string>(),
  visit(node, ctx) {
    const id = node.prop("name")
    if (typeof id !== "string") return
    if (ctx.state.has(id)) ctx.report({ message: `Step ID "${id}" is used twice in its workflow`, path: ["stepId"] })
    ctx.state.add(id)
  },
})

export default [summaryLength, uniqueOperationIds, serverUrls, stepIds]
```

`aspec lint` imports each module once through its module hook: TypeScript runs without a build step, and `@api-spec/lint/rule` and `@api-spec/lint/compat` resolve to the running linter, so the module needs no installed `@api-spec/lint` (install it as a dev dependency for the types). The configuration's `severity` replaces the definition's (`off` disables the rule) and its `options` are merged over `options.defaults` (the loader's [Rules from modules](../../loader/aspec-lint-yaml.md#rules-from-modules)). A library caller passes the configuration file as `ruleset` ([library](library.md)).

## `defineRule`

```ts
const defineRule: <S = undefined, O extends Options = Options>(rule: RuleDefinition<S, O>) => RuleDefinition<S, O>
```

Returns the definition as given, typed: the state type `S` is inferred from `create`, the options type `O` from `options.defaults` (`ctx.options.max` is a `number` above; an option the defaults do not declare is a type error). A rule without `create` has `ctx.state: undefined`. `defineRule` is also the one place a deprecated rule field warns: a rule that uses one gets one `DeprecationWarning` naming the rule when its module loads ([deprecation](stability.md#deprecation)); no field is deprecated in 1.0.

A definition need not go through `defineRule` (a value typed `RuleDefinition` is a rule too); `defineRule` gives the inference and the warning.

## Rule fields

`RuleDefinition<S, O>` is **one options object**. **Extension point** (options object: new optional fields are minor). A new field's default reproduces the behaviour of a rule that does not set it; changing a default is a major change.

| Field | Type | Default | Meaning |
|---|---|---|---|
| `id` | `string` | required | Canonical id: the result `code` (and the key `aspec-lint.yaml` enables the rule by). |
| `severity` | `Severity` | required | The rule's severity: `error`, `warn`, `info`, `hint` (results carry `0`–`3`). The configuration's severity, then a report's own `severity`, replace it. |
| `description` | `string` | none | One line: what the rule checks (`explain`, SARIF `rules`). |
| `documentationUrl` | `string` | none | The rule's documentation (results' `documentationUrl`, SARIF). |
| `families` | `readonly Family[]` | every family that has one of the rule's targets | API types the rule runs on: `openapi`, `asyncapi`, `arazzo`, `graphapi`, `protoapi`, or a registered provider's family. |
| `versions` | `readonly string[]` | every version | Catalog versions the rule runs on: `oas2`, `oas3_0`, `oas3_1`, `oas3_2`, `async2`, `async3`, `arazzo1`, `graphapi`, `protoapi`, or a provider's version. |
| `options` | `{ readonly defaults: O }` | `{}` | The rule's default options. The configuration that enables the rule merges its own options over them; `ctx.options` is the result. The engine does not merge them itself (a host that builds rulesets without the loader passes the merged options). |
| `kinds` | `readonly string[]` or `Readonly<Record<string, Visitor<S, O>>>` | none | Kind targets: format kinds (`oas:Operation`) or canonical labels (`Operation`), with the rule's `visit`; or a visitor per kind or label. |
| `paths` | `Readonly<Partial<Record<Family, PathTree<S, O>>>>` | none | Path targets: a [path tree](#path-trees) per family. |
| `follow` | `Follow` | `"written"` | `$ref` handling of path targets ([path spaces](#path-spaces)). Kind targets always follow `$ref`s. |
| `once` | `boolean` | `true` | Kind targets: check each object once over every kind and scope it is visited with. `false`: once per (value, kind, scope) visit. |
| `when` | `NodeFilter<S, O>` | none | Filter of the kind targets: the rule's visitors run where it returns true. |
| `visit` | `Visitor<S, O>` | none | The visitor of the kind targets given as a list. |
| `leave` | `Visitor<S, O>` | none | Kind targets: runs after the node's children were walked (post-order: Redocly's `leave` visitors), with the node as `visit` saw it; skipped where `once` or `when` skipped the visit. |
| `ref` | `Visitor<S, O>` | none | Runs at `$ref` sites of the rule's kinds (`node.ref()` describes the reference). |
| `create` | `(options: O) => S` | none | Collector: the state, created before the walk (per document, or per owner with `scope`). |
| `finalize` | `(ctx: RuleContext<S, O>) => void` | none | Collector: runs after the walk; reports here are placed at the root unless they name a place. |
| `scope` | `string` | none (one state per document) | Scoped collector: a kind or label (`arazzo:Workflow`, `Operation`) that owns a state ([collectors](#collectors-scope-and-finalize)). |
| `messages` | `Messages` | none | Message templates per profile, filled by `ctx.message(id, args)` ([messages](#messages)). |
| `locations` | `RuleLocations` | Spectral's conventions | Location opt-ins: `keys`, `related`, `missingMember` ([location opt-ins](#location-opt-ins-locations)). |

A rule sees nodes only through its targets (`kinds`, `paths`, `ref` with `kinds`); a collector is a rule with targets that feed its state, `create` and `finalize`. The engine never changes a definition.

## Targets: kinds, paths, `$ref` sites

| Target | Runs at | `$ref` |
|---|---|---|
| `kinds: ["oas:Operation", "Operation"]` | every node of those format kinds or labels (a label is resolved per kind tree: `Operation` is `oas:Operation`, `asyncapi:Operation`, `gql:Operation`, `proto:Method`, `ovl:Action` when a provider gives it that label) | followed: a target is visited at its written path with the site's kind and scope (`node.followed` true), once per (value, kind, scope) |
| `kinds: { "oas:Schema": visitA, "asyncapi:Schema": visitB }` | the same, a visitor per kind or label | the same |
| `paths: { openapi: { "/paths": { "/*": { visit } } } }` | every node the path tree matches, in the family's documents | by `follow`: `"written"` sees the `$ref` object as written, `"resolved"` continues into the target |
| `ref: visit` with `kinds` | the `$ref` sites of those kinds | the site itself |

Kind targets run on the document's kind tree: a node has a format kind (`oas:Schema`, prefixed by the family's prefix) and canonical labels (`Api`, `Operation`, `Input`, `Output`, `Type`, `Field`, `Enum`, `EnumValue`, `Server`, `SecurityScheme`, `Example`, `Service`, …), some of them decided by the value or the scope (an `Input` message is a received one). Vendor labels are namespaced (`redocly:…`). **Extension point** (open string set: new kinds and labels are minor). A rule that names a kind or label no tree has never runs; that is not an error.

### Path trees

`PathTree<S, O>` is a json-crawl 1.3 rule tree whose keys are positions:

| Key | Matches |
|---|---|
| `"/name"` | the member `name` |
| `"/x-*"` | members whose key starts with `x-` (string keys only) |
| `"/*"` | any member or index |
| `"/**"` | any depth **below** the position |
| `"/0"` | the array index 0 |

Precedence: exact key, then the longest prefix, then `"/*"`; `"/**"` is carried down. Unlike a kind tree, **every** matching position runs (the positions merge; their visitors become a list). Keys are escaped as JSON pointer tokens plus one: `~1` is `/`, `~0` is `~`, `~2` is a literal `*` (`"/~1pets"` is the key `/pets`, `"/x-~2"` the key `x-*`; a key ending in an unescaped `*` is a prefix). `"/**"` applies below its position, so JSONPath `$..description` (which includes the root's own member) is `{ "/description": v, "/**": { "/description": v } }`.

A position (`PathNode`) may hold `visit`, `kinds` (only nodes whose kind or labels include one of these) and `when`. Path targets also visit positions that are not kind nodes (`node.kind` is `""` there).

## The node view

A visitor is called as `visit(node, ctx)`. `node: NodeView` is **one object per run, updated in place**: it is valid only during the call, it is read-only (the document is shared by every rule; YAML aliases are shared values), and there is no promise on its identity across calls. Copy what you keep: `path` and `writtenPath` are fresh arrays on every read; `value` may be kept (it is the document's own value, never a copy). **Extension point** (sealed engine interface: new members are minor). Rules never implement `NodeView`.

| Member | Type | Contract |
|---|---|---|
| `value` | `unknown` | the value at this position |
| `key` | `Segment \| undefined` | its key or index in `container` (undefined at the root) |
| `container` | `unknown` | the object or array the value is a member of (undefined at the root) |
| `kind` | `string` | the format kind of the position (`oas:Operation`); `""` on a path position that is no kind node |
| `labels` | `readonly string[]` | the canonical labels of this visit, the value- and scope-dependent ones included |
| `family` | `Family` | the API type of the document |
| `version` | `string` | the catalog version of the document (`oas3_1`, `async2`, `arazzo1`, `graphapi`, `protoapi`, a provider's version): the document's own version, whatever formats the ruleset declares |
| `scope` | `Scope` | `"request"`, `"response"` or `null`: the API side of the position (inverted inside callbacks and webhooks); a followed target has its site's scope |
| `path` | `JsonPath` | the path of this visit ([path spaces](#path-spaces)) |
| `writtenPath` | `JsonPath` | where the value is written in the walked document; differs from `path` only below a followed `$ref` of a `follow: "resolved"` path target |
| `followed` | `boolean` | reached through a `$ref` (a followed target, or a node below one) |
| `parent(kind?)` | `ParentView \| undefined` | the nearest kind node above, through `$ref` sites (a followed target's parent is its `$ref` site, `reference: true`), optionally the nearest of a format kind or label |
| `ref()` | `RefView \| undefined` | the `$ref` the node is written as: at a `$ref` site, or at a node bundling inlined from another file (`inlined: true`; the node is the target); undefined elsewhere |
| `prop(name)` | `unknown` | a canonical property (`name`, `description`, `deprecated`, `required`, `type`, `rawType`, `version`, `path`, `method`, `direction`, `streaming`), read through the kind tree's property sources; `undefined` where the kind has no such property |

`ParentView` (`value`, `key`, `kind`, `labels`, `path`, `reference`, `parent(kind?)`) is a kind node above the visited one; `reference` is true for a `$ref` site whose target the walk visits below it; `path` is where the node is written. **Extension point** (sealed engine interface: new members are minor).

`RefView` (`written`, `source`, `inlined`, `targetKind`, `targetPath`): `written` is the `$ref` as written in its file, `source` the file it is written in (undefined when the host does not know it), `inlined` whether the bundle holds the target in place of the `$ref`, `targetKind` the kind the target is visited with (undefined when the target does not resolve to an object), `targetPath` where the target is written (undefined when the reference does not resolve). **Extension point** (sealed engine interface: new members are minor).

## Path spaces

A path is a `JsonPath` (`readonly (string | number)[]`) from the root of the walked document. For a document read from files the walked document is the bundle: the entry file with the definitions bundling hoisted into it; results are mapped back to the file each node is written in.

| Target | `node.path` | `node.writtenPath` |
|---|---|---|
| kind targets | where the value is written (a followed target: its own written place, not the site) | the same |
| path targets, `follow: "written"` (default) | the written path; `$ref` objects are seen as written and their targets are not entered | the same |
| path targets, `follow: "resolved"` | the **resolved path**: the `$ref` site's path and the members below it (what Spectral's functions see as `context.path`, `resolved: true`) | where the value is written |

Under `follow: "resolved"`, at a local `$ref` the path continues into the target (its siblings ignored, the `$ref` object itself not visited); a `$ref` on a cycle is kept as written, as Spectral's dereference keeps it, and members the bundle hoisted from other files are not part of the resolved tree.

## The rule context

`ctx: RuleContext<S, O>` is one object per (rule, document), created before the walk. **Extension point** (sealed engine interface: new members are minor). Rules never implement it.

| Member | Contract |
|---|---|
| `options: O` | the configured options (the configuration's merged over `options.defaults`) |
| `state: S` | the collector state `create` made (undefined without `create`); with `scope`, the state of the nearest owner at or above the visited node |
| `profile: Profile` | the message profile the rule runs under: `native`, unless a built-in catalog rule runs under a vendor's profile (the configuration that set it, `LintOptions.compat`) |
| `report(report)` | reports a problem ([reports](#reports-and-how-they-become-results)) |
| `message(id, args?)` | the template `id` of the rule's `messages` in the run's profile (the native one when the profile has none), with `{name}` placeholders filled from `args` |
| `sourceDocument(url)` | the parsed document an Arazzo source description's `url` names, when the host loaded it; undefined otherwise |
| `examples(options)` | the document's example validator of `@api-spec/jv/examples` for these options: one per (document, options), shared by every rule of the run and memoized per source location (a value reached from several sites is validated once). Always provided |

`ExamplesOptions` is an options object (**Extension point**, options object: new optional fields are minor): `semantics` (`native`, `redocly` or `spectral`: whose results and wording), `closed` (objects without `additionalProperties` are closed; default: Redocly's semantics closed, the others open), `version` (the specification version; default: the document's). The validator's API is `@api-spec/jv/examples`' ([jv README](../../../jv/README.md#example-validation-api-specjvexamples)):

```ts
import { defineRule } from "@api-spec/lint/rule"

export const schemaExamples = defineRule({
  id: "schema-examples-valid",
  severity: "warn",
  kinds: ["oas:Schema"],
  visit(node, ctx) {
    const validator = ctx.examples({ semantics: "native" })
    for (const result of validator.validateSite("oas:Schema", node.value, node.writtenPath, node.scope))
      ctx.report({ message: result.message, at: result.path })
  },
})
```

Not part of the 1.0 API: `ctx.validate` (JSON Schema validation of a value), `ctx.adapterFacts(family)` (what a document's adapter knows beyond the data, such as a GraphQL schema's syntax tree; built-in rules only, published after its own review as a minor) and `ctx.bundle` (bundle facts of the built-in rules). See [stability](stability.md#after-10).

## Collectors, `scope` and `finalize`

- `create(options)` runs before the walk; its return value is `ctx.state` for every visitor and for `finalize`. State is per document (a new state for every document linted).
- `finalize(ctx)` runs once after the walk, in rule order; it reports with `at` (absolute) or `location`, else at the document root.
- With `scope: "<kind or label>"` (a scoped collector), `create` makes one state per node of that kind or label (an owner: a workflow, an operation, a message); `ctx.state` in a visitor is the state of the nearest owner at or above the visited node, one more state for the nodes outside every owner. `finalize` runs once per state after the walk, in the order the states were created.
- A collector that must see every member where it is written (`$ref` strings, discriminator mappings) uses `"/**"` path positions. Every `"/**"` rule pays per node, so prefer kinds where the semantics allow.
- Keep copies, not views: store `node.path`/`node.writtenPath` (fresh arrays) or `node.value`, never `node` itself.

## Order guarantees

These are part of the contract (design decision TR-12):

1. Visitors run in walk order (depth-first through the document); at one node, rules run in rule order (the order of the ruleset's rules).
2. `leave` runs after the node's children were walked.
3. `finalize` runs after the walk, in rule order (per scoped state, in creation order).
4. The order of results is decided only by the final sort (Spectral's order), never by the order of `report` calls. Do not rely on report order.

## Reports and how they become results

```ts
ctx.report({ message, path?, at?, location?, onKey?, from?, related?, suggest?, severity?, documentationUrl?, range? })
```

`Report` is **one options object**. **Extension point** (options object: new optional fields are minor; a new field's default keeps the previous behaviour).

| Field | Meaning | Becomes |
|---|---|---|
| `message` | the problem, one sentence (required; a non-string message is a `rule-error`) | `message` |
| `path` | a path **below** the visited node's written place (`node.writtenPath`); in `finalize`, below the root | `path` (and `pointer`, `source`, `range`) |
| `at` | an absolute path of the walked document as written (the space of `node.writtenPath`), instead of the visited node; `path` is then below `at` | the same |
| `location` | a place in one of the bundle's files (`{ source, path }`, `path` in that file), instead of a path of the bundle | `source`, `path`, `range` in that file |
| `onKey` | the key of the place instead of its value (Redocly's `reportOnKey`) | `range` of the key and `onKey: true`, **only with `locations.keys`** |
| `from` | the `$ref` site the node was reached through (Redocly's `from`): a `ReportPlace`, or `"site"` for the visit's own site | `from` (a `RelatedLocation`), **only with `locations.related`** |
| `related` | further places of the problem (each a `ReportPlace` with its own optional `message`) | `related`, **only with `locations.related`** |
| `suggest` | values the problem's value may have been meant as (Redocly's "Did you mean") | `suggest` |
| `severity` | this result's severity instead of the rule's | `severity` (`error` 0, `warn` 1, `info` 2, `hint` 3) |
| `documentationUrl` | this result's documentation | `documentationUrl` (else the rule's) |
| `range` | a range in the document's text instead of the range the path is written at (for adapters whose facts know token positions) | `range`; the path stays the report's |

A `ReportPlace` (`path`, `at`, `location`, `onKey`, `message`) names a place the same way for `from` and `related`.

Under `follow: "resolved"` a report's `path` is still below the node's **written** place and `at` is a written path: report below the node with `path`, or name absolute places from `node.writtenPath`, not from the resolved `node.path`.

How a report becomes a result (the result pipeline every rule format shares):

1. **Code and severity**: `code` is the rule's id; `severity` is the report's, else the configuration's, else the rule's, as `0`–`3`. Results of catalog rules also carry `canonical` when the configuration used another id.
2. **Place**: the path (from `path`/`at`, or `location`) is mapped through the bundle's source map to the file the node is written in: `source` is that file, `path` the path in it, `pointer` its RFC 6901 pointer (the `Result` of the library entries). A path to a member that does not exist keeps its closest existing ancestor (`locations.missingMember` decides whether the result's path keeps the member).
3. **Range**: the range the node is written at (0-based lines and characters), the key's with `onKey` and `locations.keys`, or the report's `range`.
4. **Related locations**: `from` and `related` are mapped the same way when `locations.related` is set; otherwise they are dropped.
5. **Then** the shared steps: the configuration's overrides (severity per file or pointer), suppressions (comment directives, `x-lint-ignore`, ignore files), de-duplication of identical results, and the sort.

## Location opt-ins (`locations`)

`RuleLocations` decides how a rule's results are located. Every member defaults to Spectral's conventions, so a rule without `locations` reports as a Spectral rule does. **Extension point** (options object: new optional fields are minor).

| Member | Default | Meaning |
|---|---|---|
| `missingMember` | `"closest"` | the path of a result at a member that does not exist: `"closest"` truncates it at the deepest existing node (Spectral); `"member"` keeps the member (Redocly, the native rules) while the range stays at the closest node |
| `keys` | `false` | `true`: reports with `onKey` get the key's range and `onKey: true` |
| `related` | `false` | `true`: results keep the `from` and `related` locations rules report |

`onKey`, `from` and `related` are opt-in on purpose: making them unconditional would change the results of rules that pass them without opting in (a Spectral-profile rule keeps the value's range, as Spectral reports it), and it keeps the cost of key ranges and related locations where a rule asks for them.

## Messages

`messages` maps a message id to templates per profile: `{ native: string, redocly?: string, spectral?: string }`, with `{name}` placeholders. `ctx.message(id, args)` picks the run's profile's template, else the native one, and fills the placeholders from `args`. Native messages follow [the message style](../rule-messages.md): a fact in the present tense, quoted values, no vendor names. A rule without `messages` passes its message text to `report` directly.

`Profile` is `"native" | "redocly" | "spectral" | (string & {})`. **Extension point** (open string set): a new vendor profile is minor; `ctx.message` gives the native wording for a profile the rule's `messages` do not name, so a rule never needs an exhaustive switch over it.

## Failures

A visitor, filter, `create` or `finalize` that throws does not fail the lint: the rule reports one `rule-error` result (severity error) at the visited node (the root outside the walk) with the thrown message, and its later failures in the same document are not repeated. A report without a string `message` is such a failure too. Other rules keep running.

## Types

| Type | Definition |
|---|---|
| `Severity` | `"error" \| "warn" \| "info" \| "hint"`: the authored severity |
| `Follow` | `"written" \| "resolved"` |
| `Family` | `"openapi" \| "asyncapi" \| "arazzo" \| "graphapi" \| "protoapi" \| (string & {})`. **Extension point** (open string set: new families are minor; exhaustive switches are not promised). The same declaration as `@api-spec/lint/kinds`' |
| `Scope` | `"request" \| "response" \| null` (the same values as `@api-spec/jv`'s `Scope`) |
| `Profile` | `"native" \| "redocly" \| "spectral"` |
| `Options` | `Readonly<Record<string, unknown>>` |
| `Messages` | `Readonly<Record<string, { readonly native: string; readonly redocly?: string; readonly spectral?: string }>>` |
| `Visitor<S, O>` | `(node: NodeView, ctx: RuleContext<S, O>) => void`, declared with method syntax so its parameters are bivariant (a rule with its own state and options types is still a `RuleDefinition`) |
| `NodeFilter<S, O>` | `(node: NodeView, ctx: RuleContext<S, O>) => boolean`, bivariant as `Visitor` |
| `PathNode<S, O>` | `{ visit?, kinds?, when? }` |
| `PathTree<S, O>` | `PathNode<S, O>` plus `` [key: `/${string}`]: PathTree<S, O> | undefined `` |
| `JsonPath`, `Segment` | `readonly Segment[]`, `string \| number` |
| `FileLocation` | `{ source: string \| null; path: JsonPath }`: a place in one file of the bundle (`null`: a source-less document) |
| `Range`, `Position` | `{ start: Position; end: Position }`, `{ line: number; character: number }` (0-based) |
| `Suggestion` | `string \| number \| boolean \| null` |
