# `aspec-lint.yaml` format reference

`aspec-lint.yaml` (also `.aspec-lint.yaml`, `aspec-lint.yml`, `aspec-lint.json`, or the `lint:` section of `aspec.yaml`) is aspec lint's configuration: the built-in presets and rule files it extends, settings of the catalog rules, declarative rules over the canonical model, rules from JavaScript or TypeScript modules, API scoping, and the configurations of other tools it runs through those tools. One declarative rule written against canonical kinds runs on OpenAPI 2.0–3.2, AsyncAPI 2.x/3.x, Arazzo, GraphQL schemas and protobuf (ProtoAPI) documents. The file is validated against a JSON Schema; every invalid value is reported with its path, file, line and column.

aspec lint looks for the configuration in the working directory: `aspec-lint.*` (the leading dot optional), else an `aspec.yaml` with a `lint:` section (both at once is an error). The `lint:` section holds the members below, or names a file: `lint: { config: ./lint.yaml }`.

```yaml
# aspec-lint.yaml
extends:
  - aspec:recommended                 # a native preset; [aspec:all, recommended] takes a mode
  - ./conventions                     # a rule file, or a directory of them (*.yaml, *.yml, *.json, code-point order)
rules:
  operation-name-camel-case:          # a declarative rule: it has `on`
    description: Operation identifiers are camelCase, so generated clients get idiomatic method names.
    on: Operation
    formats: [openapi, asyncapi]
    then: { property: name, casing: camel }
    severity: error
  operation-tags-present: off         # a setting of a catalog rule: a severity, or { severity, options }
  path-segment-casing: { severity: error, options: { casing: snake } }
apis:
  - name: orders
    entry: specs/orders/openapi.yaml  # one document (relative to this file)
    rules: { operation-tags-present: error }
  - name: legacy-billing
    glob: "legacy/*/openapi.yaml"     # every matching document
overrides:
  - apis: [legacy-*]                  # API name patterns
    rules: { operation-name-camel-case: warn }
  - files: ["**/beta/*.yaml"]         # document globs
    rules: { operation-tags-present: off }
```

## Top level

| Member | Value |
|---|---|
| `extends` | a string or a list. Each entry is one of: a native preset (`aspec:spec`, `aspec:recommended`, `aspec:all`, `aspec:security`); a preset another tool runs (`spectral:oas`, `spectral:asyncapi`, `spectral:arazzo`, `redocly:<preset>` such as `redocly:recommended`, `graphql-eslint:<preset>` such as `graphql-eslint:schema-recommended`); a Spectral ruleset file (a `.spectral.*` file, a JavaScript or TypeScript module, or a YAML/JSON file with Spectral's members or a rule with `given`), run by Spectral; or a rule file of this format, or a directory of them. A preset or a Spectral ruleset takes a mode: `[name, recommended]` (default), `[name, all]` or `[name, off]`. A vacuum ruleset extended with `off` drops its `extends` of vacuum's built-in sets: with every rule off, none of their rules could run. Rule files are read before the file that extends them, each once; they may hold `extends`, `rules`, `formats`, `description` and `x-` members. URLs are not read. |
| `rules` | rule id → a declarative rule (an object with `on`, `kinds` or `paths`, [below](#rules)), a rule defined in a module (`{ module: ./rules.ts }`, see [Rules from modules](#rules-from-modules)), or a setting. A setting is a severity (`error`, `warn`, `info`, `hint`, `off`, `0`–`3`), `{ severity }` or `{ severity, options }` (`options`: a catalog rule's options, which `aspec lint explain <rule>` lists and the [rule pages](../rules/README.md) describe). It names a rule defined earlier (here or in an extended rule file), a rule of the native catalog by id (a catalog rule no extended preset has starts at its default severity), or a rule of a preset or Spectral ruleset in `extends` (the setting is passed to that tool). A later definition of the same id replaces the earlier one; `off` disables a rule and keeps its severity; a severity enables it. A setting that names no rule is an error. |
| `formats` | the default `formats` of the declarative rules of this file (in rule files too). |
| `parserOptions` | `{ duplicateKeys }`: the severity of the parser's diagnostic for a duplicate key. |
| `import` | configuration files of other tools, each run unchanged by its own tool beside the native rules, with their results in aspec lint's output: `.spectral.*` (Spectral), `redocly.yaml` (Redocly) and `buf.yaml` (buf, the lint section of the protobuf module it belongs to) by name, any other file as `{ file, dialect: spectral \| redocly \| vacuum \| buf }` (a vacuum ruleset runs through Spectral: its own rules run, `extends` of vacuum's built-in sets are refused). The object form takes `rules`: rule codes of that tool → `off`, results of those rules are dropped (`aspec lint convert --keep import` writes it for the rules it converted). Paths are relative to this file. `rules` settings do not reach imported files. An imported `buf.yaml` runs once for its module, not again as the module's nearest `buf.yaml`. The tool's packages must be installed ([below](#other-tools)). |
| `ignoreFiles` | ignore files ([format below](#ignore-file)), relative to this file: read instead of the `.aspec-lint-ignore.yaml` next to this file; the `--ignore-file` option (library: `ignoreFiles`) replaces them in turn. |
| `apis` | the APIs of the repository: `{ name, entry \| glob, rules? }`. A document belongs to the APIs whose `entry` is its path or whose `glob` matches it (relative to the configuration's directory). `rules` holds settings only. |
| `overrides` | `{ apis?, files?, rules }` with `apis`, `files` or both: settings for the documents of the APIs whose names match `apis` (glob patterns) or whose paths match `files` (globs relative to the configuration's directory; a pattern without `/` matches the file name). `rules` holds settings only. |
| `description`, `x-…` | documentation and extensions, ignored. |

A document's settings are applied over `rules` in this order: the `rules` of every API it belongs to, in `apis` order, then every matching override, in order; later settings win. The settings of `apis` and `overrides` apply to the native rules, and a setting of a rule of a preset or Spectral ruleset in `extends` is passed to that tool for their documents only; a catalog rule that only they name runs only on their documents. `aspec lint config print` shows each catalog rule's setting and the entries that set it.

## Other tools

A configuration runs another tool when `extends` names one of its presets or a Spectral ruleset, or `import:` names its configuration file. Without an `aspec-lint.yaml`, a `.spectral.*` file (`.spectral.yaml`, `.yml`, `.json`, `.js`, `.mjs`, `.cjs`, `.ts`, `.mts`, `.cts`; the leading dot optional) and a `redocly.yaml` found in the working directory run through their tools, without native rules; `aspec:recommended` runs only when no configuration of any kind is found. Each tool reads, resolves and checks the document with its own code; its results carry the tool's name (`tool`) and are reported after the native results of the document.

The tools are optional peer dependencies of `@api-spec/lint`: install the ones your configuration uses next to it. A configuration whose tool is missing fails with an error that names the packages to install.

| Tool | Configuration | Packages to install |
|---|---|---|
| Spectral | `.spectral.*`, `spectral:*` presets, vacuum rulesets | `@stoplight/spectral-core`, `@stoplight/spectral-parsers`, `@stoplight/spectral-ref-resolver`, `@stoplight/spectral-ruleset-bundler`, `@stoplight/spectral-rulesets` |
| Redocly | `redocly.yaml`, `redocly:*` presets | `@redocly/openapi-core` |
| graphql-eslint | `graphql-eslint:*` presets, settings of `@graphql-eslint/<rule>` | `@graphql-eslint/eslint-plugin`, `eslint` |
| buf | the lint section of a protobuf module's `buf.yaml` | the `buf` program on `PATH`, or `@bufbuild/buf` |

**Protobuf.** The native protobuf rules take their settings from `aspec-lint.yaml` only (by native rule id, like any catalog rule). The lint section of a module's `buf.yaml` belongs to buf: when the nearest `buf.yaml` above a module's files has one, buf runs on the module through its own program, beside the native rules (without configuration, beside `aspec:recommended`). `aspec lint convert buf.yaml` turns the lint settings of `buf.yaml` into settings of the native protobuf rules ([convert](../migration/convert.md)).

Remote configurations are not read. Tool results are suppressed only by the [ignore file](#ignore-file) (`<tool>:<code>` entries) and exact `aspec:ignore` comments; each tool also applies its own ignore files and comments when it runs.

## Rules

| Member | Value |
|---|---|
| `on` (or its synonym `kinds`) | a kind or a list of kinds: canonical (`Api`, `Service`, `Operation`, `Input`, `Output`, `Type`, `Field`, `Enum`, `EnumValue`, `Server`, `SecurityScheme`, `Example`) or of a format (`oas:Operation`, `asyncapi:Message`, `arazzo:Step`, `proto:Method`, `gql:Field`, every kind of the kind trees). |
| `paths` | path targets per API type (`openapi`, `asyncapi`, `arazzo`, `protoapi`, `graphapi`): positions keyed by compact patterns or nested keys, each with `when`, `then` and `kinds`; the rule's `when`/`then` are the defaults of positions without their own. A pattern is a JSON pointer whose segments may be `*` (any key or index), `**` (any number of segments, none included), `prefix*` (a key with that prefix) or `{a,b,c}` (one of several names or prefixes): `/paths/*/{get,put}/responses/4*`, `/**/description`. In names, `~0` is `~`, `~1` is `/` and `~2` a literal `*` (`/paths/~1pets~1{id}`). A rule with `paths` runs on the tree engine. |
| `follow` | `written` (default) or `resolved`: path targets see `$ref`s as written or followed into their targets. |
| `formats` | API types and versions the rule runs on: the families `openapi`, `asyncapi`, `arazzo`, `protoapi`, `graphapi` (a family stands for all its versions) and the versions `oas2`, `oas3_0`, `oas3_1`, `oas3_2`, `async2`, `async3`, `arazzo1`. Any other name is an error; `aspec lint convert` turns the format names of other tools' rulesets into these. |
| `when` | a check or a list of checks that the node must pass (all of them) for the rule to apply. |
| `then` | a check or a list of checks; each failing check reports its own results. |
| `severity` | `error`, `warn` (default), `info`, `hint`, `off`, `0`–`3`. |
| `message` | the result's message, with placeholders: `{error}` (the assertion's message), `{property}` (the member's name in quotes, `The document` at the root), `{value}` (the value there, quoted), `{path}` (the result's pointer, `#/…`), `{description}` (the rule's description). Nothing else is evaluated. Without a message the result's message is the assertion's. |
| `description`, `documentationUrl`, `category` (string or list), `aliases` (other names `aspec:ignore` comments and ignore-file entries accept for the rule), `resolved` (`true`: crawl the resolved tree instead of the document as written), `x-…` | metadata. |

A rule written for another tool (a `given`/`then` rule, a configurable rule with `subject` and `assertions`) is not a declarative rule: `aspec lint convert` turns it into one. A rule with a `dialect` member is an error that says so.

## Rules from modules

A rule can be a tree rule written in TypeScript or JavaScript with `defineRule` (the rule API of [`@api-spec/lint/rule`](rule.md)):

```yaml
rules:
  operation-ids-camel: { module: ./rules/naming.ts }                   # the module's rule with this id
  x-internal-paths: { module: ./rules/naming.ts, severity: error }
  max-operations: { module: ./rules/limits.ts, options: { max: 50 } }
```

| Member | Value |
|---|---|
| `module` | the module's path, relative to this file. Its default export is a definition or a list of them (`export default [ruleA, ruleB]`); the definition whose `id` is the rule's name is the rule. Each module is imported once with `import()`: a TypeScript module runs through Node's type stripping, without a build step, and its imports (`@api-spec/lint/rule` among them) resolve from its own directory, so `@api-spec/lint` must be installed where the module can import it. |
| `severity` | the rule's severity instead of the definition's; `off` disables it. |
| `options` | merged over the definition's `options.defaults` (the rule reads them as `ctx.options`). |

The rule runs on the tree engine with the definition's targets, `families` and `versions` (which also give it its formats: its versions', else its families', else any format); its results carry the messages its reports give. A module that does not load, or has no rule of that name, is an error at the rule.

## Checks

A check selects a subject on the node and applies assertions to it:

| Member | Meaning |
|---|---|
| `property` | a canonical property: `name`, `description`, `deprecated`, `required`, `type`, `rawType`, `version`, `path`, `method`, `direction`, `streaming` (model README "Canonical properties"). Results are at the member that holds the value (`operationId`, `info/title`, `options/deprecated`), or at the node when a key names it (a field's name). A property the node's format or kind does not have makes the check not apply: a `then` check is skipped, a `when` check fails (the rule does not apply). |
| `field` | a raw member: a name, a dot path (`info.contact`), a JSON pointer (`/x-ext/a~1b`), or `@key` (the node's key). `$ref` objects are read as written. |
| neither | the node itself. |
| `keys: true` | the subject is the list of the object's keys; failures of item assertions are reported at the key's member. |
| `formats` | the check applies only to these families or versions (the names of the rule's `formats`); on others it passes. |
| `message` | replaces the messages of this check's failures. |
| `not` | a nested check (on the same node) that must fail. |
| `name: …`, `deprecated: …` (any canonical property) | shorthand: a value is `{ property, const: value }`, an object is `{ property, … }`. `when: { deprecated: true }`, `when: { name: { pattern: "Id$" } }`. |

**Absent subjects.** A subject is absent when its value is undefined (a member the node does not have). On an absent subject only the presence assertions (`defined`, `undefined`, `truthy`, `falsy`, `nonEmpty`) and `count` decide; every other assertion passes. Presence is therefore required only by a presence assertion such as `defined: true`, and a `when` check with value assertions only passes on an absent subject.

### Assertions

Item assertions (`pattern`, `notPattern`, `casing`, `enum`, `disallowed`) check each item of an array subject and each key of a `keys: true` subject, else the value itself, and report each failing item at its place. The other assertions check the subject as a whole. A subject (or an item) of a type the assertion does not check fails and says which type it has (`"name" is a number, not a string`). Messages name the subject by its member (`"description"`, `The document` at the root, `Key "x"` for a key) and quote values as JSON.

| Assertion | Subject | Passes when | Message on failure |
|---|---|---|---|
| `defined: true` / `false` | any | the subject is defined / is not | `"info" has no "description"` / `"x-internal" is not allowed` |
| `undefined: true` / `false` | any | the opposite of `defined` | as `defined` |
| `truthy: true`, `falsy: false` | any | the value is truthy (not `undefined`, `null`, `false`, `0`, `NaN` or `""`) | `"info" has no "description"` |
| `falsy: true`, `truthy: false` | any | the value is falsy | `"deprecated" is true, not a falsy value` |
| `nonEmpty: true` | any | the value is not `undefined`, `null`, `""`, `[]` or `{}` | `"info" has no "description"` (absent or `null`), `"info" has an empty "description"` |
| `nonEmpty: false` | any | the value is absent, `null` or empty | `"tags" is not empty` |
| `or: [a, b, …]` | object | at least one of the members is present (`null` counts as present) | `"info" has neither "a" nor "b"` / `has none of "a", "b" or "c"` |
| `xor: [a, b, …]` | object | exactly one is present | as `or` when none; `"info" has both "a" and "b"` / `has "a", "b" and "c"; only one is allowed` |
| `requireAll: [a, b, …]` | object | every one is present; reported at each missing member | `"info" has no "a"` |
| `mutuallyExclusive: [a, b, …]` | object | at most one is present | as `xor` with several |
| `mutuallyRequired: [a, b, …]` | object | all or none are present | `"info" has "a" without "b"` |
| `pattern` / `notPattern` | strings (items) | the string matches / does not match the regular expression | `Value "x" of "name" does not match "^[a-z]+$"` / `… matches "…"` |
| `casing` | strings (items) | the string is in the case style: `flat`, `camel`, `pascal`, `kebab`, `snake`, `upper-kebab`, `upper-snake`, or `{ type, digits }` (`digits: false`: no digits; by default digits are allowed after the first character) | `Value "Get_pets" of "operationId" is not camelCase` |
| `enum: [...]` | any (items) | the value equals one of the values (JSON equality) | `Value "x" of "in" is not one of "query", "path" or "header"` (one value: `is not "a"`) |
| `disallowed: [...]` | any (items) | the value equals none of the values | `Value "x" of "in" is not allowed` |
| `const: v` | any | the value equals `v` (JSON equality) | `"version" is "2", not "1"` |
| `minLength: n`, `maxLength: n` | string, array, object | the size is at least / at most `n`: the characters (Unicode code points) of a string, the items of an array, the keys of a `keys: true` subject, the members of an object | `"description" has 6 characters, fewer than 10` / `more than 10` |
| `length: n` or `{ min, max }` | string, array, object | the size is exactly `n`, or within the bounds (non-negative integers, `min` ≤ `max`) | `"tags" has 3 items, not 2` |
| `format` | string; number for `int32`, `int64`, `float`, `double` | the value is valid for the JSON Schema format (`date`, `time`, `date-time`, `iso-time`, `iso-date-time`, `duration`, `uri`, `uri-reference`, `uri-template`, `url`, `email`, `hostname`, `ipv4`, `ipv6`, `regex`, `uuid`, `json-pointer`, `json-pointer-uri-fragment`, `relative-json-pointer`, `byte`); a value of another type passes | `Value "x" of "x-sunset" is not a valid "date"` |
| `schema: {…}` | any | the value is valid against the JSON Schema (`@api-spec/jv`); the schema must compile | `"x-meta" does not match the schema: …`, at the failing place inside the value |
| `contains: [...]` | array | the array holds each of the values (JSON equality); reported once per missing value | `"tags" does not contain "c"` |
| `sortOrder` | array | the items (or, with `{ direction, property }`, their `property`) are in `asc` or `desc` order: numbers by value, strings by code point; all strings or all numbers. Reported once, at the first item out of order | `"tags" is not in ascending order: "b" comes before "a"` |
| `ref` | any | `true`: the subject as written is a `$ref` object (also one bundling inlined); `false`: it is not; a regular expression: it is a `$ref` whose reference as written in its file matches (`./pet.yaml`, not the bundle pointer) | `"schema" is not a reference` / `is a reference to "#/…"` / `Reference "x" does not match "…"` |
| `references` | any | `used` / `unused`: a local `$ref` of the document targets the subject or a place inside it / none does; `resolvable`: the subject's own `$ref`, if any, names a place of the document | `"Pet" is not referenced` / `is referenced` / `Reference "#/x" does not resolve` |
| `unique: <kind>` | primitives (items) | the value appears once among the nodes of the scope: the nearest ancestor of that kind or label (`Api`: the document, `Service`, `Type`, `oas:PathItem`, `arazzo:Workflow`, …); later occurrences are reported, a node without such an ancestor passes. Only in top-level `then` checks | `Value "a" of "operationId" is not unique in the API` |
| `definedAt` | primitives (items) | each value occurs among the values at the places of the path pattern (`/tags/*/name`) in the document; reported after the walk. Only in top-level `then` checks | `Value "b" is not defined in "/tags/*/name"` |
| `count` | any | `{ path, min, max }`: the subject has between `min` and `max` places matching the relative pattern `path` (`responses/4*`); an absent subject has none | `"get" has 1 place matching "responses/4*", fewer than 2` |

Regular expressions (`pattern`, `notPattern`, `ref`) are written as `/source/flags`, compiled with exactly those flags, or as a source alone, compiled with the `u` flag. An expression that does not compile, like any invalid assertion value, is a configuration error with its path.

## Ignore file

`.aspec-lint-ignore.yaml` lists accepted results: each entry suppresses the results of one rule at exactly one place of one document. aspec lint reads it next to the configuration file (`aspec-lint.yaml`, or the tool configuration file given or found), else in the working directory; `ignoreFiles` and `--ignore-file` name other files in the same format. `aspec lint --generate-ignore-file` writes the results of the documents linted into it, keeping the entries of other documents.

```yaml
api/openapi.yaml:
  operation-description:
    - "#/paths/~1pets/get"
    - "#/paths/~1pets~1%7Bid%7D/delete"
  spectral:oas3-schema:
    - "#/components/schemas/Pet"
https://example.com/shared.yaml:
  info-contact:
    - "#"
```

- **Documents**: a path relative to the ignore file's directory (`/` separators), or an absolute URL (`file:` URLs name local files). A result is matched by the file it is written in.
- **Rules**: a result code. A native rule also matches by its canonical id and aliases. `<tool>:<code>` (`spectral:oas3-schema`, `redocly:operation-4xx-response`) matches only that external tool's results; a bare code matches the results of that code from any tool.
- **Pointers**: a JSON Pointer (RFC 6901) in URI fragment form: `#` then the pointer, with `~1` for `/` and `~0` for `~` in a key, and characters a URI fragment cannot hold percent-encoded (RFC 3986: `%20` for a space, `%7B` and `%7D` for braces); `#` alone is the document's root. An entry suppresses results at exactly that node, not below it.
- What is not of this shape (a document that is not a mapping, a rule whose value is not a list, a pointer that is not a URI fragment, a bad percent-encoding or `~` escape) is left out with a note naming its line; a file that is not valid YAML suppresses nothing. `--report-unused-suppressions` lists the entries that suppressed nothing in the documents linted.
- Generated files are sorted by document, rule and pointer (code point order). A generation refuses to rewrite a file that holds entries it cannot read.

External tools apply their own ignore files themselves (for example `.redocly.lint-ignore.yaml` next to `redocly.yaml`).
