# `aspec-lint.yaml` format reference

`aspec-lint.yaml` (also `.aspec-lint.yaml`, `aspec-lint.yml`, `aspec-lint.json`) is aspec lint's native configuration: declarative rules over the canonical model of `@api-spec/lint-model` (design 04 §4.2), the built-in rulesets and rule files they extend, severity settings and API scoping (04 §4.4). One rule written against canonical kinds runs on OpenAPI 2.0–3.2, AsyncAPI 2.x/3.x and protobuf (ProtoAPI) documents. The file is validated against a JSON Schema (`loader/src/native/schema.ts`); every invalid value is reported with its path, file, line and column.

```yaml
# aspec-lint.yaml
extends:
  - spectral:oas                      # built-in rulesets, Spectral's modes: [spectral:oas, all]
  - ./conventions                     # a rule file, or a directory of them (*.yaml, *.yml, *.json, code-point order)
rules:
  operation-name-camel-case:          # a declarative rule: it has `on`
    description: Operation identifiers are camelCase, so generated clients get idiomatic method names.
    on: Operation
    formats: [openapi, asyncapi]
    then: { property: name, casing: camel }
    severity: error
  operation-tags: off                 # a setting of a rule from `extends`: a severity, or { severity }
apis:
  - name: orders
    entry: specs/orders/openapi.yaml  # one document (relative to this file)
    rules: { operation-tags: error }
  - name: legacy-billing
    glob: "legacy/*/openapi.yaml"     # every matching document
overrides:
  - apis: [legacy-*]                  # API name patterns
    rules: { operation-name-camel-case: warn }
  - files: ["**/beta/*.yaml"]         # document globs, as Spectral's overrides
    rules: { operation-tags: off }
```

## Top level

| Member | Value |
|---|---|
| `extends` | a string or a list: a built-in ruleset name (`spectral:oas`, `spectral:asyncapi`, `aspec:protoapi`, any name the host registers), `[name, mode]` with `recommended` (default), `all` or `off`, a path to a Spectral ruleset (a `.spectral.*` file, a JavaScript or TypeScript module, a URL, or a YAML/JSON file with Spectral's members or a rule with `given`; also `[path, mode]`), or a path to a rule file or a directory of rule files. Built-in and Spectral rulesets are compiled together with Spectral's `extends` semantics (an extended Spectral ruleset's `overrides` do not apply, as in Spectral); rule files are read before the file that extends them, each once (cycles end). |
| `rules` | rule id → a declarative rule (an object with `on`, `kinds`, `paths` or `dialect`), a rule defined in a module (`{ module: ./rules.ts }`, see [Rules from modules](#rules-from-modules)), or a setting (`error`, `warn`, `info`, `hint`, `off`, `0`–`3`, `{ severity }`, or `{ severity, options }` for a catalog rule: its native options, chapter 15, which `aspec lint explain` lists) of a rule defined earlier (by its name, or the result code of its IR rules) or of a catalog rule (its canonical id, or a vendor id every vendor means the same rules by, D-65). A later definition of the same id replaces the earlier one; `off` disables a rule and keeps its severity; a severity enables it. A setting naming neither is an error. |
| `formats` | the default `formats` of the declarative rules of this file (in rule files too). |
| `parserOptions` | `{ duplicateKeys, incompatibleValues }`: the severities of the parser's diagnostics, as in Spectral rulesets. |
| `import` | vendor configuration files merged below this one (design 14 §14.5): `.spectral.*` and `redocly.yaml` by name, any other file as `{ file, dialect: spectral \| redocly \| vacuum }` (vacuum rulesets are never discovered, D-58). Each is compiled with its own tool's semantics into a layer of catalog settings; per cell, an explicit setting (a file's `rules`, version sections, overrides) beats a preset one (`extends`), then this file beats the imports and a later import beats an earlier one. |
| `ignoreFiles` | ignore files (Redocly's `.redocly.lint-ignore.yaml` format or vacuum's), relative to this file: read instead of the one found next to `redocly.yaml` or in the working directory; the `--ignore-file` option (library: `ignoreFiles`) replaces them in turn. |
| `apis` | the APIs of the repository: `{ name, entry \| glob, rules? }`. A document belongs to the APIs whose `entry` is its path or whose `glob` matches it (relative to the configuration's directory). |
| `overrides` | `{ apis?, files?, rules }`: settings for the documents of the APIs whose names match `apis` (glob patterns) or whose paths match `files` (Spectral's override globs). |
| `description`, `x-…` | documentation and extensions, ignored. |

A configuration that sets catalog rules its IR does not have, or imports vendor files, is merged as layers; `aspec lint config print` shows each catalog rule's winning setting and the files that set it. A configuration whose only member is one `import:` entry (besides `ignoreFiles`, `description` and `x-` members) is that vendor file, loaded by its own front end exactly as when it is given or discovered itself, so its results are unchanged (what `aspec lint migrate` writes by default). When merged as a layer, this file brings parser options only when it writes `parserOptions`, and formats only when it has rules, so an imported vendor file's parser options and formats apply.

On protobuf modules the module's `buf.yaml` is the base: this file's declarative rules are added and its settings applied on top (by `protoapi-*` name or buf id); the settings of what it extends do not apply there. Spectral and Redocly configurations lint JSON and YAML documents only.

A document's settings are applied over `rules` in this order: the `rules` of every API it belongs to, in `apis` order, then every matching override, in order. Rule files (the files `extends` names) may hold `extends`, `rules`, `description` and `x-` members only.

## Rules

| Member | Value |
|---|---|
| `on` (or its synonym `kinds`) | a kind or a list of kinds: canonical (`Api`, `Service`, `Operation`, `Input`, `Output`, `Type`, `Field`, `Enum`, `EnumValue`, `Server`, `SecurityScheme`, `Example`) or of a format (`oas:Operation`, `asyncapi:Message`, `arazzo:Step`, `proto:Method`, `gql:Field`, every kind of the kind trees). |
| `paths` | path targets per API type (`openapi`, `asyncapi`, `arazzo`, `protoapi`, `graphapi`): positions keyed by compact patterns (`/paths/*/{get,put}/responses/4*`, `/**/description`) or nested keys, each with `when`, `then` and `kinds`; the rule's `when`/`then` are the defaults of positions without their own. A rule with `paths` runs on the tree engine. See [the format reference](../docs/rules/format/README.md). |
| `follow` | `written` (default) or `resolved`: path targets see `$ref`s as written or followed into their targets (Spectral's `resolved: true`). |
| `dialect` | `spectral`: checks read `field` and absent values as Spectral does; `redocly`: a Redocly configurable rule (`subject`, `assertions`, `where`, `message`, `severity`, `versions`), compiled by the Redocly dialect. |
| `formats` | families (`openapi`, `asyncapi`, `protoapi`) or Spectral format names (`oas2`, `oas3`, `oas3_0`, `oas3_1`, `oas3_2`, `aas2`, `aas2_0` … `aas2_6`, `aas3`, `aas3_0`, `aas3_1`, `protoapi`); a family stands for all its versions. |
| `when` | a check or a list of checks that the node must pass (all of them) for the rule to apply. |
| `then` | a check or a list of checks; each failing check reports its own results. |
| `severity` | `error`, `warn` (default), `info`, `hint`, `off`, `0`–`3`. |
| `message` | a Spectral message template: `{{error}}` (the assertion's message), `{{property}}`, `{{value}}`, `{{path}}`, `{{description}}`, `#{{print("property")}}`. Without a message the result's message is the rule's `description`, else the assertion's message (Spectral's rule). |
| `description`, `documentationUrl`, `category` (string or list), `aliases` (ids of other tools, accepted by comment ignores), `resolved` (`true`: crawl the resolved tree instead of the document as written), `x-…` | metadata. |

## Rules from modules

A rule can be a tree rule written in TypeScript or JavaScript with `defineRule` (the rule API of `@api-spec/lint/rule`, design chapter 16 §16.4), such as the module `aspec lint convert --emit ts` writes:

```yaml
rules:
  operation-ids-camel: { module: ./aspec-lint.rules.ts }               # the module's rule with this id
  x-internal-paths: { module: ./aspec-lint.rules.ts, severity: error }
  max-operations: { module: ./rules/limits.ts, options: { max: 50 } }
```

| Member | Value |
|---|---|
| `module` | the module's path, relative to this file. Its default export is a definition or a list of them (`export default [ruleA, ruleB]`); the definition whose `id` is the rule's name is the rule. Each module is imported once, through the same module hook as JavaScript rulesets: TypeScript runs without a build step, and `@api-spec/lint/rule`, `@api-spec/lint/compat` and Spectral's packages resolve to the running aspec lint, so the module needs no installed `@api-spec/lint` beside it. |
| `severity` | the rule's severity instead of the definition's; `off` disables it. |
| `options` | merged over the definition's `options.defaults` (the rule reads them as `ctx.options`). |

The rule runs on the tree engine with the definition's targets, `families` and `versions` (which also give it its formats: the versions' formats, every OpenAPI 3 version together as `oas3`, else its families' formats); its results carry the messages its reports give. A module that does not load, or has no rule of that name, is an error at the rule.

## Checks

A check selects a subject on the node and applies assertions to it:

| Member | Meaning |
|---|---|
| `property` | a canonical property: `name`, `description`, `deprecated`, `required`, `type`, `rawType`, `version`, `path`, `method`, `direction`, `streaming` (model README "Canonical properties"). Results are at the member that holds the value (`operationId`, `info/title`, `options/deprecated`), or at the node when a key names it (a field's name). A property the node's format or kind does not have makes the check not apply: a `then` check is skipped, a `when` check fails (the rule does not apply). |
| `field` | a raw member: a name, a dot path (`info.contact`), a JSON pointer (`/x-ext/a~1b`), or `@key` (the node's key). `$ref` objects are read as written. |
| neither | the node itself. |
| `keys: true` | the subject is the list of the object's keys; failures of item assertions are reported at the key's member. |
| `formats` | the check applies only to these families or formats (others pass). |
| `optional: true` | accepted for compatibility; value assertions are skipped on an absent subject anyway (D-69). |
| `message` | replaces the messages of this check's failures. |
| `not` | a nested check (on the same node) that must fail. |
| `name: …`, `deprecated: …` (any canonical property) | shorthand: a value is `{ property, const: value }`, an object is `{ property, … }`. `when: { deprecated: true }`, `when: { name: { pattern: "Id$" } }`. |

On an absent subject (an undefined property or member) value and member assertions are skipped, as Spectral and Redocly skip absent values (D-69): presence is required only through a presence assertion (`defined: true`, `truthy`, `nonEmpty`), which decides alone. A `when` check of value assertions on an absent subject therefore passes, as Redocly's `where`.

### Assertions

Messages are Spectral's where a Spectral core function does the same check, so results of declarative rules and Spectral rulesets read alike. Array subjects apply the item assertions (`pattern`, `notPattern`, `casing`, `enum`, `const`, `disallowed`) to each item.

| Assertion | Passes when | Message |
|---|---|---|
| `defined: true` / `false`, `undefined: true` | the subject is (not) defined | `"x" property must be defined` / `must be undefined` |
| `truthy`, `falsy` | JavaScript truthiness | `must be truthy` / `must be falsy` |
| `nonEmpty: true` / `false` | not `undefined`, `null`, `""` or `[]` | `must not be empty` / `must be empty` |
| `or: [a, b]`, `xor: [a, b]` | at least one / exactly one member of the object (Spectral's `or`/`xor`) | Spectral's |
| `requireAll: [a, b]` | every member present (reported at each missing member) | `"a" property must be defined` |
| `mutuallyExclusive: [a, b]` | at most one present | `"a" and "b" must not be defined together` |
| `mutuallyRequired: [a, b]` | all or none present | `All or none of "a", "b" must be defined` |
| `pattern`, `notPattern` | a string (does not) match the regular expression (`source` or `/source/flags`) | Spectral's `pattern` |
| `casing` | `flat`, `camel`, `pascal`, `kebab`, `cobol`, `snake`, `macro`, or `{ type, disallowDigits, separator: { char, allowLeading } }` (Spectral's `casing`) | `must be camel case` |
| `enum: [...]` | a primitive is one of the values | Spectral's `enumeration` |
| `const: v` | the value equals `v` (JSON equality) | `"b" must be equal to "a"` |
| `disallowed: [...]` | a primitive is none of the values | `"b" must not be one of: "b"` |
| `minLength`, `maxLength` | the length of a string or array, the number of an object's keys | `must have a length of at least 10` |
| `length: n` or `{ min, max }` | exact length; Spectral's `length` (numbers measured as themselves) | Spectral's for `{ min, max }` |
| `format` | a string format of JSON Schema (`date`, `date-time`, `email`, `uri`, `uuid`, `ipv4`, … ajv-formats "full") | `"x-sunset" property must match format "date"` |
| `schema: {…}` | the value is valid against the JSON Schema (`@api-spec/jv`, Spectral's `schema` function) | Spectral's |
| `contains: [...]` | an array (or a string, as a list of one) holds every value | `must contain "c"` |
| `sortOrder` | `asc`, `desc` or `{ direction, property }` (strings compared lower-cased) | `must be sorted in ascending order` |
| `ref` | `true`: the subject as written is a `$ref` object (also one that bundling inlined); `false`: it is not; a pattern: its `$ref` as written in its file matches (`./pet.yaml`, not the bundle pointer) | `must be a reference` |
| `references` | `used` / `unused`: a local `$ref` of the bundle targets the node (or a location inside it) / none does; `resolvable`: the subject's `$ref` resolves within the bundle | `#/components/schemas/Pet is not referenced` |
| `unique` | a kind or label (`Api`, `Service`, `Type`, `oas:PathItem`, `arazzo:Workflow`, …): the primitive value appears once in the scope (the node's nearest ancestor of that kind; `Api`: the document); later occurrences are reported. Only in top-level `then` checks. | `"x" must be unique in the API (also at #/…)` |
| `definedAt` | a path pattern (`/tags/*/name`): each primitive value of the subject (or its items) occurs among the values at the pattern's places in the document; reported after the walk. Only in top-level `then` checks. | `"b" is not defined at /tags/*/name` |
| `count` | `{ path, min, max }`: the subject has between `min` and `max` places matching the relative pattern `path` (`responses/4*`); an absent subject has none. | `"get" property must have at least 1 place matching "responses/4*"` |

## Differences from Spectral and Redocly

- Like Spectral (whose `given` matches only what exists) and Redocly, a value assertion on an absent subject is skipped (D-69); write `defined: true` to require the member.
- `field: "@key"` with a value assertion prints the key; Spectral prints the value at the key's path (`Object{}`).
- Redocly's assertion set maps onto this vocabulary (`defined`, `pattern`, `notPattern`, `enum`, `const`, `disallowed`, `nonEmpty`, `minLength`, `maxLength`, `casing`, `sortOrder`, `mutuallyExclusive`, `mutuallyRequired`, `requireAny` → `or`, `required` → `requireAll`, `contains`, `ref`, `schema`); its messages, subject locators, `where` chains and key locations are the converter's part (STATUS stage C7).
