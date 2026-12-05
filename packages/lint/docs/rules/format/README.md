# Declarative rules: the format reference

A rule of `aspec-lint.yaml` (and of the rule files it extends) is written in YAML or JSON and compiled to a tree rule of aspec lint's engine: it names **targets** (kinds of nodes, or places of the document by path), filters them with **`when`** checks and reports the failures of its **`then`** checks. This page describes every member; `loader/aspec-lint-yaml.md` describes the rest of `aspec-lint.yaml` (`extends`, `import`, `apis`, `overrides`, settings) and the assertion vocabulary in full.

```yaml
rules:
  operation-4xx-response:                     # a kind rule: every OpenAPI operation below paths
    kinds: oas:Operation
    when: { field: responses, defined: true }
    then: { count: { path: "responses/4*", min: 1 }, message: Operation has no 4xx response }
  path-keys-no-trailing-slash:                # a path rule: a compact pattern per API type
    severity: warn
    paths:
      openapi:
        /paths/*:
          then: { field: "@key", notPattern: "./$", message: Path ends with a slash }
  operation-tag-defined:                      # a collector: values must occur elsewhere in the document
    kinds: oas:Operation
    then: { field: tags, definedAt: /tags/*/name }
```

## Rule members

| Member | Meaning |
|---|---|
| `on`, `kinds` | kind targets (synonyms; write one of them): a canonical kind (`Api`, `Service`, `Operation`, `Input`, `Output`, `Type`, `Field`, `Enum`, `EnumValue`, `Server`, `SecurityScheme`, `Example`) or a format kind (`oas:Operation`, `asyncapi:Message`, `arazzo:Step`, `proto:Method`, `gql:Field`) or a list of them. The rule visits every node of those kinds. |
| `paths` | path targets per API type (`openapi`, `asyncapi`, `arazzo`, `protoapi`, `graphapi`): positions written as compact patterns or nested keys (below). |
| `follow` | how path targets see `$ref`s: `written` (default: the `$ref` object as written, its target not entered) or `resolved` (through local references into their targets, as Spectral's `resolved: true` sees the document; results are mapped to where the value is written). `resolved: true` on a rule with `paths` means `follow: resolved`. |
| `when` | a check or a list: the node must pass all of them for the rule to apply. With `paths`, the rule's `when` and `then` are the defaults of positions that have none of their own. |
| `then` | a check or a list; each failing check reports its own results. |
| `formats` | families (`openapi`, `asyncapi`, `protoapi`, `graphapi`) or Spectral format names (`oas3_1`, `aas2_6`, …) the rule runs on. |
| `dialect` | `spectral`: checks read `field` and absent values as Spectral does (below); `redocly`: a Redocly configurable rule (below). |
| `severity`, `message`, `description`, `documentationUrl`, `category`, `aliases`, `x-…` | as for every rule: `error`, `warn` (default), `info`, `hint`, `off`; Spectral's message templates (`{{error}}`, `{{property}}`, `{{value}}`, `{{path}}`, `#{{print("property")}}`). |

A rule with `on`/`kinds` only is a kind rule (the model engine runs it too, `--engine model`); a rule with `paths` (or `follow: resolved`) runs on the tree engine under every engine choice.

## Path targets

`paths` maps each API type to positions. A position's key is a **compact pattern**: a JSON pointer whose segments may be

| Segment | Matches |
|---|---|
| `name` | the member `name` (or the array index `0`, `1`, …), escaped: `~1` is `/`, `~0` is `~`, `~2` is a literal `*` (`/paths/~1pets~1{id}` is the path `/pets/{id}`; braces inside a name are literal) |
| `*` | any member or index |
| `prefix*` | any member whose name starts with `prefix` (`x-*`, `4*`) |
| `{a,b,c}` | one of the names or prefixes, when the whole segment is braced (`{get,put,post}`, `{4*,5*}`) |
| `**` | any number of segments, none included (`/**/description` is every `description` member at any depth, the root's own included) |

`/` alone is the root. A position holds `when`, `then` and `kinds` (only nodes of these kinds or labels at the position, e.g. `kinds: oas:Schema` below `/**/properties/*`), and further positions below it as nested keys:

```yaml
paths:
  openapi:
    /paths:
      /*:
        /{get,put,post,delete}:
          then: { property: description, defined: true }
        /parameters/*:
          when: { field: in, const: query }
          then: { field: name, casing: camel }
```

Every position that matches a node runs, also when several patterns of one rule reach it (`/paths/*/get` and `/paths/*/*` both run at a `get` operation). The checks of a path position read the node at the position (`field`, `@key`, the node itself); canonical properties (`property: name`) apply where the position is a node of a kind that has them.

## Checks and assertions

A check selects a subject on the node (`property`, `field`, `keys: true`, or the node itself), may be limited to `formats`, carries `message`, `not` and canonical property shorthands, and applies assertions. The assertion vocabulary is listed in `loader/aspec-lint-yaml.md` ("Assertions"); the superset adds:

| Assertion | Passes when | Message |
|---|---|---|
| `definedAt: <pattern>` | each primitive value of the subject (or of its items) occurs among the values at the pattern's places in the document (`/tags/*/name`). Reported after the walk, at each value that is not found. Top-level `then` items only. | `"b" is not defined at /tags/*/name` |
| `count: { path, min, max }` | the subject has between `min` and `max` places matching the relative pattern `path` (`responses/4*`, `{a,b}/**/x`); an absent subject has none | `"get" property must have at least 1 place matching "responses/4*"` |
| `unique: <kind or label>` | a primitive value appears once in its scope: the nearest node of that kind or label above (`unique: arazzo:Workflow`, `unique: oas:PathItem`; `Api`: the document). Top-level `then` items only. | `"x" must be unique in the arazzo:Workflow (also at #/…)` |

Value assertions skip an absent subject, as Spectral and Redocly do (D-69); write `defined: true` to require it. `count` decides about an absent subject itself.

## Dialects

**`dialect: spectral`** makes the rule's checks behave as Spectral's runner and core functions: `field` selects Spectral's targets (`@key`: each key of the object; a JSONPath `$.a[*].b`; else a lodash path `a.b`), a field on a value that is not an object is that value itself, and `schema` reports an absent subject (`"x" property must exist`). `key: true` (this dialect only) checks the node's own key, as a Spectral `given` ending in `~` gives it to the functions. `aspec lint convert` writes converted Spectral rules in this dialect so their results stay Spectral's; `property` and `keys` are not part of it.

**`dialect: redocly`** is a Redocly configurable rule (`rule/…` of `redocly.yaml`) written in `aspec-lint.yaml`: `subject`, `assertions`, `where`, `message`, `severity` (`error`, `warn`, `off`), `suggest`, `reference` as Redocly reads them, and `versions` (Redocly's spec versions: `oas2`, `oas3_0`, `oas3_1`, `oas3_2`, `async2`, `async3`, `arazzo1`; default all). It is compiled by the same Redocly dialect as `redocly.yaml`'s rules, with Redocly's messages and locations. Plugin assertion functions are not available here (they stay with `redocly.yaml`).

```yaml
rules:
  rule/tag-description:
    dialect: redocly
    versions: [oas3_0, oas3_1]
    subject: { type: Tag, property: description }
    assertions: { minLength: 13, pattern: /\.$/ }
    message: Tag description must be at least 13 characters and end with a full stop.
    severity: error
```

## Examples

**AsyncAPI 2 and 3 in one rule** (2.x channel keys by path, 3.x channel addresses by kind):

```yaml
rules:
  channels-kebab-case:
    paths:
      asyncapi:
        /channels/*:
          then: { field: "@key", casing: kebab, formats: [aas2] }
    kinds: asyncapi:Channel
    then: { field: address, casing: kebab, formats: [aas3] }
```

**Arazzo, scoped collector and references between workflows:**

```yaml
rules:
  step-id-unique:
    kinds: arazzo:Step
    then: { field: stepId, unique: arazzo:Workflow }
  depends-on-defined:
    paths:
      arazzo:
        /workflows/*/dependsOn/*:
          then: { definedAt: /workflows/*/workflowId, message: 'Workflow "{{value}}" is not defined' }
```

**Every OpenAPI schema property described, through references (Spectral's `resolved: true`):**

```yaml
rules:
  schema-properties-described:
    follow: resolved
    paths:
      openapi:
        /paths/*/*/responses/*/content/*/schema/properties/*:
          then: { field: description, truthy: true }
```

**Cross-format universal** (OpenAPI, AsyncAPI, protobuf, GraphQL operations):

```yaml
rules:
  operation-described:
    on: Operation
    then: { property: description, truthy: true }
```
