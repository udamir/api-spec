# GraphQL parity data (stage TG)

Test data and oracle for porting graphql-eslint's schema rules to aspec lint (design chapter 16, §16.6.7, stage TG). Nothing here is a rule: the rules are in `src/rules/native/graphql/`. This folder holds the oracle's pins (in `@api-spec/lint`'s dev dependencies), holds graphql-eslint's own rule tests converted to fixtures, the oracle's results on a corpus of public GraphQL schemas, the rule inventory with the mapping, and the parity runner that compares aspec lint with them.

## Contents

| Path | What |
|---|---|
| `test/graphql-parity/data.ts` | the data contract (types only) the converters write and the runner reads |
| `test/graphql-parity/rules.json` | the inventory: every rule of the plugin with category, scope decision, presets and their settings, options (JSON Schema), messages and, for the rules in scope, the planned mapping |
| `test/graphql-parity/fixtures/rule-tests.json` | 360 converted cases with graphql-eslint's results (below) |
| `test/graphql-parity/fixtures/corpus/summary.json`, `test/graphql-parity/fixtures/corpus/<name>.tsv` | the oracle on the GraphQL corpus: per schema the source pin, hash, gqlapi status and the problems, one per TSV line, sorted |
| `test/graphql-parity/fixtures/known-differences.json` | accepted differences of aspec lint (empty until TG) |
| `test/graphql-parity/fixtures/LICENSE-graphql-eslint` | the MIT licence of the converted tests |
| `test/graphql-parity/seeds/<rule>.graphql` | aspec's cases for the 7 graphql-js rules graphql-eslint does not test |
| `test/graphql-parity/test/parity.test.ts`, `test/graphql-parity/test/aspec-lint.ts` | data checks and the parity suites (the converted cases, the corpus differential) |
| `test/graphql-parity/vite.config.ts` | the suite's own vitest root, with the linter's sources |

Scripts (in `packages/lint/scripts/convert/`, run from `packages/lint` as `pnpm graphql:inventory`, `pnpm graphql:convert-tests` and `pnpm graphql:oracle-corpus`; each output is byte-stable on re-run):

- `graphql-eslint-inventory.ts`: writes `test/graphql-parity/rules.json` and the inventory table below.
- `graphql-eslint-rule-tests.ts`: writes `test/graphql-parity/fixtures/rule-tests.json`.
- `graphql-eslint-corpus.ts`: writes `test/graphql-parity/fixtures/corpus/`.
- `graphql-eslint-shared.ts`: the oracle (graphql-eslint under ESLint's `Linter` with a flat config, `NODE_ENV=test` so graphql-eslint does not cache the first graphql-config for the process, unused disable directives not reported, as in its RuleTester).

Tests: `pnpm test:graphql` in `packages/lint` (the suite's own vitest root; `packages/lint/vite.config.ts` does not include it), also run by `@api-spec/lint`'s `verify` and `test:parity`. It runs in full in the default `pnpm verify`, not only with `FAST_LINT_FULL=1`: it has no sample size (all 371 cases and the whole corpus) and takes about 5 s. The sources (graphql-eslint's checkout and the corpus schemas) are read from the test corpus, `FAST_LINT_TEST_CORPUS` (default `../fast-linter-test-corpus` next to the monorepo), pinned in its `SOURCES.tsv`.

## The oracle

`@graphql-eslint/eslint-plugin` **4.4.2** (2026-10-14) is the latest stable release at least two weeks old (5.0.0 came out on 2026-11-23); the design's "vendored graphql-eslint 4.x". Its peer `eslint` is pinned at **10.17.0** (supported since 4.4.1, which removed `context.getSourceCode`), `graphql` at **16.15.0** (4.4.2 requires `^16`); the optional peers `@apollo/subgraph` (federation) and `json-schema-to-ts` (types) are not installed. graphql-eslint's own tests ran under ESLint 9.22.0: the converter compares the start positions of every invalid case with the test's snapshot, and all 129 cases with a snapshot agree under ESLint 10.

## Converted rule tests

The converter executes each rule's test file (`test/graphql-parity/src/rules/<id>/index.test.ts`, `__tests__/<id>.spec.ts`) with a capturing stand-in for graphql-eslint's RuleTester and applies the RuleTester's normalisation (default case names, `removeTrailingBlankLines` on invalid code, the case's `parserOptions` as its only `languageOptions`). Each case records code, options (regular expressions as `{ "$regexp": "/…/flags" }`), parser options (checkout paths as `<root>/…`, with the files they name), the declared error count and graphql-eslint's problems (rule, message, line, column, end). A case whose oracle result disagrees with its declared count, its literal messages or its snapshot positions is flagged; there are none.

| Source | Cases |
|---|---|
| graphql-eslint's rule tests | 250 |
| the rules' documentation examples (`meta.docs.examples`, the example as its own schema) | 58 |
| aspec seeds, each as its own schema and against a separate minimal schema | 52 |
| dropped: operation documents (`known-directives`, `naming-convention`, `alphabetize`, … cases on queries and fragments) | 42 |

Every one of the 33 rules has at least one case where graphql-eslint reports it.

## The GraphQL corpus

Public schemas, sparse checkouts in the test corpus pinned by commit in `SOURCES.tsv`; each is linted as its own schema file (graphql-config `schema` pointing at the file) with the union of `schema-recommended`, `schema-all` and `schema-relay` (their settings never conflict, so a preset's results are the union's results of its rules).

| Name | Repository | Licence | Lines | Problems | Rules reporting | gqlapi 0.6.0 |
|---|---|---|---|---|---|---|
| graphql-github | octokit/graphql-schema | MIT | 72143 | 3263 | 11 | ok |
| graphql-shopify-hydrogen (Storefront API) | Shopify/hydrogen | MIT | 15350 | 1594 | 13 | ok |
| graphql-linear | linear/linear | MIT | 46434 | 3536 | 15 | ok |
| graphql-artsy-metaphysics | artsy/metaphysics | MIT | 50529 | 5700 | 15 | ok |
| graphql-swapi | graphql/swapi-graphql | MIT | 1167 | 229 | 6 | ok |
| graphql-saleor | saleor/saleor | BSD-3-Clause | 39716 | 7735 | 14 | ok |
| graphql-relay (Relay's test schema) | facebook/relay | MIT | 1262 | 627 | 13 | ok |

GitLab is not included: its repository commits no schema file (the GraphQL reference is generated Markdown), and introspecting gitlab.com is not a pinned, licensed source. The whole corpus lints in about 2.5 s under graphql-eslint.

## Rule inventory

64 rules in the plugin; 33 in scope: the 22 own rules of category `Schema` without `no-unused-fields`, and the 11 graphql-js type-system validations graphql-eslint wraps. Presets: `recommended` = `schema-recommended` (20 rules), `all` = `schema-all` (29), `relay` = `schema-relay` (4); settings in `test/graphql-parity/rules.json`. Classes as §16.6.7: **L** node-local, **C** context (reads a referenced type), **X** collector, **S** source facts.

<!-- inventory:start -->
| Rule | Source | Class | Presets | Options | Needs | GraphAPI kinds | Notes |
|---|---|---|---|---|---|---|---|
| `alphabetize` | plugin | L | all | `fields`, `values`, `selections`, `variables`, `arguments`, `definitions`, `groups` | member order as written; definition order (source facts) for `definitions` | gql:Object, gql:Interface, gql:InputObject (fields), gql:Enum (values), gql:Field/gql:Operation/gql:Directive args, directive usages, gql:Document (definitions) | options name AST kinds (`fields`, `arguments`), translated at load; `groups` ordering |
| `description-style` | plugin | S | recommended, all | `style` | description style (block or inline) per node | every described node |  |
| `input-name` | plugin | L | all | `checkInputType`, `caseSensitiveInputType`, `checkQueries`, `checkMutations` | root type by name (`Mutation`, `Query`), argument type name | gql:Operation (mutation, query), gql:Argument |  |
| `known-argument-names` | graphql-js | X | recommended, all | – | directive definitions vs directive usages' arguments | directive usages, gql:Directive |  |
| `known-directives` | graphql-js | X | recommended, all | `ignoreClientDirectives` | directive definitions and locations vs usages | directive usages, gql:Directive | `ignoreClientDirectives` applies to operations only |
| `known-type-names` | graphql-js | X | recommended, all | – | type definitions vs type references (gqlapi must keep unknown references) | every type usage, components |  |
| `lone-schema-definition` | graphql-js | S | recommended, all | – | duplicate `schema` definitions | gql:Document |  |
| `naming-convention` | plugin | L | recommended, all | `types`, `Argument`, `DirectiveDefinition`, `EnumTypeDefinition`, `EnumValueDefinition`, `FieldDefinition`, `FragmentDefinition`, `InputObjectTypeDefinition`, `InputValueDefinition`, `InterfaceTypeDefinition`, `ObjectTypeDefinition`, `OperationDefinition`, `ScalarTypeDefinition`, `UnionTypeDefinition`, `VariableDefinition`, `allowLeadingUnderscore`, `allowTrailingUnderscore` | names; parent type name for `[parent.name.value=…]` selectors | gql:Object, gql:Interface, gql:Union, gql:Scalar, gql:InputObject, gql:Enum, gql:Field, gql:Operation, gql:Argument, gql:InputField, gql:EnumValue, gql:Directive | kind keys and the certified selector subset compiled to kinds + `when`; other esquery selectors rejected |
| `no-hashtag-description` | plugin | S | recommended, all | – | `#` comments directly before definitions and members | gql:Document |  |
| `no-root-type` | plugin | L | all | `disallow` | root type names from the schema | gql:Document (root types) | reports each `type`/`extend type` of the root (source facts) |
| `no-scalar-result-type-on-mutation` | plugin | C | all | – | kind of the referenced result type | gql:Operation (mutation) |  |
| `no-typename-prefix` | plugin | L | recommended, all | – | parent type name | gql:Object, gql:Interface (fields) | extension nodes are separate AST nodes in graphql-eslint, merged by gqlapi (source facts) |
| `no-unreachable-types` | plugin | X | recommended, all | – | reachability from the root types and directive definitions (graphql-eslint `getReachableTypes`) | gql:Object, gql:Interface, gql:Union, gql:Scalar, gql:InputObject, gql:Enum | ≈ unused components |
| `possible-type-extension` | graphql-js | S | recommended, all | – | extensions and the kinds of their targets | gql:Document |  |
| `provided-required-arguments` | graphql-js | X | recommended, all | – | required arguments of directive definitions vs usages | directive usages, gql:Directive |  |
| `relay-arguments` | plugin | C | relay | `includeBoth` | argument types (scalar check through the referenced type) | gql:Field, gql:Operation returning `…Connection` |  |
| `relay-connection-types` | plugin | C | relay | – | `edges`/`pageInfo` field types | gql:Object (and other kinds named `…Connection`) |  |
| `relay-edge-types` | plugin | C | relay | `withEdgeSuffix`, `shouldImplementNode`, `listTypeCanWrapOnlyEdgeType` | the edge types reached from connections, `Node` interface, list item types | gql:Object |  |
| `relay-page-info` | plugin | C | relay | – | the `PageInfo` type and its field types; reports a missing `PageInfo` at the document start | gql:Document, gql:Object |  |
| `require-deprecation-date` | plugin | L | all | `argumentName` | `@deprecated` arguments; the current date (`can be removed` after the date) | deprecated elements (directive usages) | results depend on the day of the run |
| `require-deprecation-reason` | plugin | L | recommended, all | – | `@deprecated(reason:)` usage | deprecated elements (directive usages) |  |
| `require-description` | plugin | L | recommended, all | `types`, `rootField`, `ignoredSelectors`, `DirectiveDefinition`, `EnumTypeDefinition`, `EnumValueDefinition`, `FieldDefinition`, `InputObjectTypeDefinition`, `InputValueDefinition`, `InterfaceTypeDefinition`, `ObjectTypeDefinition`, `OperationDefinition`, `ScalarTypeDefinition`, `UnionTypeDefinition` | descriptions; root type names for `rootField` | gql:Object, gql:Interface, gql:Union, gql:Scalar, gql:InputObject, gql:Enum, gql:Field, gql:Operation, gql:InputField, gql:Argument, gql:EnumValue, gql:Directive | kind options and `ignoredSelectors` (esquery) translated at load |
| `require-field-of-type-query-in-mutation-result` | plugin | C | all | – | fields of the referenced mutation result type | gql:Operation (mutation) |  |
| `require-nullable-fields-with-oneof` | plugin | L | all | – | `@oneOf` usage, field nullability | gql:Object, gql:InputObject |  |
| `require-nullable-result-in-root` | plugin | L | all | – | root type names, result nullability, the referenced type's name | gql:Operation (query, mutation) |  |
| `require-type-pattern-with-oneof` | plugin | L | all | – | `@oneOf` usage, field names | gql:Object |  |
| `strict-id-in-types` | plugin | L | recommended, all | `acceptedIdNames`, `acceptedIdTypes`, `exceptions` | root type names, field types | gql:Object | visits definitions only (not extensions) |
| `unique-directive-names` | graphql-js | S | recommended, all | – | duplicate directive definitions | gql:Document |  |
| `unique-directive-names-per-location` | graphql-js | X | recommended, all | – | `repeatable` of the directive definition vs usages at one location | directive usages |  |
| `unique-enum-value-names` | plugin | X | recommended, all | – | case-insensitive duplicates among the values of one definition or extension | gql:Enum | extension nodes are separate AST nodes in graphql-eslint, merged by gqlapi (source facts) |
| `unique-field-definition-names` | graphql-js | S | recommended, all | – | duplicate fields (lost by gqlapi's maps) | gql:Document |  |
| `unique-operation-types` | graphql-js | S | recommended, all | – | duplicate root operation types in `schema`/`extend schema` | gql:Document |  |
| `unique-type-names` | graphql-js | S | recommended, all | – | duplicate type definitions | gql:Document |  |

Out of scope (31): `executable-definitions`, `fields-on-correct-type`, `fragments-on-composite-type`, `known-fragment-names`, `lone-anonymous-operation`, `lone-executable-definition`, `match-document-filename`, `no-anonymous-operations`, `no-deprecated`, `no-duplicate-fields`, `no-fragment-cycles`, `no-one-place-fragments`, `no-undefined-variables`, `no-unused-fields`, `no-unused-fragments`, `no-unused-variables`, `one-field-subscriptions`, `overlapping-fields-can-be-merged`, `possible-fragment-spread`, `require-import-fragment`, `require-selections`, `scalar-leafs`, `selection-set-depth`, `unique-argument-names`, `unique-fragment-name`, `unique-input-field-names`, `unique-operation-name`, `unique-variable-names`, `value-literals-of-correct-type`, `variables-are-input-types`, `variables-in-allowed-position` — operation/document rules, and `no-unused-fields`, which needs the operation documents.
<!-- inventory:end -->

## Planned mapping (TG)

- **Input.** The GraphQL adapter (T6) parses the SDL with graphql-js and converts it with gqlapi; all seven corpus schemas convert. Rules visit the GraphAPI kind tree (`gql:Document`, `gql:Operation` for root fields, `gql:Object`, `gql:Interface`, `gql:Union`, `gql:Scalar`, `gql:InputObject`, `gql:Enum`, `gql:EnumValue`, `gql:Field`, `gql:InputField`, `gql:Argument`, `gql:Directive`); locations come from the adapter's name-token ranges.
- **Source facts** (`ctx.adapterFacts("graphapi")`, keyed by GraphAPI path) for what gqlapi merges or drops: duplicate definitions (types, fields, directives, `schema`, root operation types), extensions and their targets, `#` comments before definitions, description style, definition order. graphql-eslint visits `extend …` nodes separately (`no-typename-prefix`, `unique-enum-value-names`, `no-root-type`, `naming-convention` on `…Extension` keys), so the facts must say which definition or extension a member came from.
- **Options** naming AST kinds (`naming-convention`, `alphabetize`, `require-description`) are translated at load; `naming-convention`'s certified selector subset compiles to kinds plus `when`; other esquery selectors (and `require-description`'s `ignoredSelectors`) are rejected and listed as known differences.
- **Catalog**: presets `graphql-eslint:schema-recommended`, `graphql-eslint:schema-all`, `graphql-eslint:schema-relay` (aliases: the plugin's config names), rule aliases `<id>` and `@graphql-eslint/<id>`, messages byte for byte under the `graphql-eslint` profile.

## Findings for TG

- **Invalid SDL linted as its own schema is a fatal error, not a rule result.** With graphql-config's schema pointing at the linted file (the usual setup, and the corpus runs), graphql-eslint reports one `Parsing error: [graphql-eslint] Error while loading schema: …` whenever graphql-js rejects the schema; the graphql-js rules (`known-type-names`, `known-directives`, `known-argument-names`, `provided-required-arguments`, `unique-directive-names-per-location`, `unique-field-definition-names` on one definition, `unique-operation-types` in one `schema`) report as rules only against a separate schema. The seeds record both variants; aspec lint's parity profile has to reproduce the fatal message or list it as a known difference.
- `require-deprecation-date` compares the date with the day of the run (`… сan be removed`, with a Cyrillic `с` in graphql-eslint's message); the cases use past and far-future dates, so results are stable for decades.
- `relay-page-info` checks the `PageInfo` type once per process unless `NODE_ENV=test`; the oracle runs per file.
- Options may hold regular expressions (`naming-convention`'s `forbiddenPatterns`, `requiredPattern`); ESLint's JSON configs cannot, flat configs can. `migrate` needs the same `$regexp` encoding or a string form.
- `no-unused-fields` is excluded (needs the operation documents); `known-directives`' `ignoreClientDirectives` concerns operations only.

## Parity runner

`test/graphql-parity/test/parity.test.ts` runs the data checks (one oracle pinned everywhere, 33 rules covered, no flagged case, corpus counts consistent) and the two parity suites, the GraphQL gate of §16.8.2: `test/graphql-parity/test/aspec-lint.ts` lints each case's SDL as its own schema with the case's rule written as `@graphql-eslint/<id>` (ESLint's `[severity, options]` shape) in an `aspec-lint.yaml`, on the tree engine, and maps aspec lint's results to graphql-eslint problems (1-based columns; a syntax error as `fatal` with graphql-eslint's prefix and the parser's 0-based column, as ESLint reports parse errors). Both suites compare multisets of (rule, message, line, column), with end positions where graphql-eslint gives them; `test/graphql-parity/fixtures/known-differences.json` maps `<rule> <source>#<case name>` (or `<corpus name>#<problem key>`) to the reason a difference is accepted, and a listed case must still differ.

Results at stage TG: the corpus differential is identical on all seven schemas (22,684 problems); of the 360 converted cases 322 are identical and 38 are known differences:

| Cause | Cases |
|---|---|
| graphql-eslint cannot build the case as its schema (graphql-config's `schema` is the linted file) and reports one fatal `Error while loading schema`; aspec lint builds the file tolerantly as its schema and reports the rules' problems | 30 |
| the case is linted against a separate schema (`graphQLConfig.schema` is other SDL); aspec lint lints the file as its own schema | 7 |
| ESLint's inline `# eslint-disable` comments are not read | 1 |

Run: `pnpm test:graphql` in `packages/lint` (the suite's own vitest root; `test/graphql-parity/vite.config.ts` resolves the linter's sources).
