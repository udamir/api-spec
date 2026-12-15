# Stability, versioning and the compatibility suite

What `@api-spec/lint` and `@api-spec/jv` promise from 1.0, entry by entry; which changes need a major version; how members are deprecated; and the suite that enforces it. Before 1.0 there is no compatibility promise: a 0.x version may change any entry, and a breaking change raises the minor version (0.1 → 0.2) and is listed in the changelog. The public surface is kept small so that it can be frozen at 1.0, and everything else is internal. The review that decided each export is [api-review.md](../api-review.md).

## Classes of entries

| Class | Guarantee |
|---|---|
| **frozen** | public, semver: removing or incompatibly changing a member needs a major version; the meaning of every member is part of the contract |
| **product** | public product surface under the same semver |
| **follows Spectral** | the shape of Spectral 6's API, which it reproduces; no guarantee of aspec lint's own beyond it |
| **internal** | no guarantee: any release, a patch included, may change or remove it |

| Package | Entry | Class | Exports | Reference |
|---|---|---|---|---|
| `@api-spec/lint` | `@api-spec/lint/rule` | frozen | 27 (`defineRule` and 26 types) | [rule](rule.md) |
| | `@api-spec/lint/kinds` | frozen | 12 (`defineKinds`, `registerKinds` and 10 types) | [kinds](kinds.md) |
| | `@api-spec/lint/compat`: `hosted`, `spectralKernel`, `HostedFunction`, `SpectralThen`, `SpectralRuleInfo`, `SpectralCoreFunction` | frozen (the converter helpers) | 6 | [compat](compat.md#the-converter-helpers) |
| | `@api-spec/lint/compat`: `Visitor` and the rule types it names | frozen (the same declarations as `/rule`'s) | 19 | [rule](rule.md) |
| | `@api-spec/lint/compat`: the Spectral facades | follows Spectral | 21 | [compat](compat.md) |
| | `@api-spec/lint` (`.`) | product | 36 | [library](library.md) |
| | `@api-spec/lint/embed` | product | 31 | [library](library.md#api-speclintembed) |
| | `@api-spec/lint/convert` | product | 27 | [convert](convert.md) |
| | `@api-spec/lint/reporters` | product | 14 | [formats](formats.md) |
| | `@api-spec/lint/reporters/redocly` | product | 17 | [formats](formats.md#api-speclintreportersredocly-redocly-clis-formats) |
| | `@api-spec/lint/cli` | internal (the `@api-spec/cli` package's command module: `run`, `processIO`, `CliIO`, `RunHooks`) | 12 | – |
| `@api-spec/jv` | `@api-spec/jv` (`.`) | frozen | 19 | [jv README](../../../jv/README.md#api-specjv) |
| | `@api-spec/jv/examples` | frozen | 20 | [jv README](../../../jv/README.md#example-validation-api-specjvexamples) |
| | `@api-spec/jv/internal` | internal (the Spectral-kernel helpers `@api-spec/lint` runs on) | 37 | [jv README](../../../jv/README.md#internal-no-compatibility-guarantee-api-specjvinternal) |

Also public under the same semver: the `aspec-lint.yaml` schema, and the `aspec lint` command's flags and exit codes (product surface of the `@api-spec/cli` package). Also frozen, as identifiers: built-in kind names, canonical labels, family and catalog version names, profile names; a rename keeps the old name as an alias for at least one major version.

`@api-spec/lint` depends on the exact version of `@api-spec/jv` it was built with, so `@api-spec/jv/internal` always matches it. Other consumers use `@api-spec/jv` and `@api-spec/jv/examples` only.

**Internal** (no guarantee; not reachable through the `exports` map, or `@internal` and stripped from the published types): the IR (`TreeRule`, `SpectralRule`, `NativeRule`), the compiler, states and programs, the walk kernel, the route planner, the query package, the model library, the v1 native rule API, the catalog contract, the built-in kind-tree objects and their lookup functions, the worker protocol (`worker.mjs` is spawned by URL, not an `exports` entry), the cache formats, `LintOptions.engine` (`aspec lint --engine`), the parsed-document input, `RuleContext.adapterFacts` and `RuleContext.bundle`, and the members of the opaque handles (`LoadedRuleset` beyond `source`, `files`, `notes`; `@api-spec/jv`'s `SchemaNode` and `PreparedSchema`).

## Supported environments

Node ≥ 22.18. TypeScript ≥ 5.4 for every public entry's declarations (checked with 5.4 and 7.0, Node16 and bundler resolution, `skipLibCheck` off); no entry but the internal `/cli` needs `@types/node` or the DOM's types. ESM only.

## What needs a major version

- removing or renaming an exported member, a rule field, a report field or a node-view member;
- narrowing an accepted input (a parameter type, an option's values) or widening a returned type (a new value in a closed set a caller reads);
- changing the meaning of a node-view member, a path space, the scope values, `once`, the visitor order or the report-to-result mapping;
- changing a default;
- renaming a kind, label, family, version or profile without an alias;
- adding a required member to a type users implement (`KindsProvider`, `KindTree`, `RuleDefinition`).

## What does not

- new exports, rules, kinds, labels, families and catalog versions;
- new optional fields of an options object (their default keeps the previous behaviour) and new members of a sealed engine interface;
- new values of an open string set;
- a kind-tree `revision` that adds positions;
- result changes that restore vendor parity (the parity contract with Spectral, Redocly, vacuum and buf: a result that differs from the vendor's is a bug).

## Extension points

Every place the API is meant to grow is marked in the reference pages and the type comments with one of these markers:

| Marker | Where | Rule |
|---|---|---|
| **Extension point** (sealed engine interface: new members are minor) | `NodeView`, `ParentView`, `RefView`, `RuleContext`, `Linter`, `Explanation`, `RuleExplanation` | implemented by the engine only; users never implement them, so a new member breaks no one |
| **Extension point** (options object: new optional fields are minor) | `RuleDefinition`, `Report`, `RuleLocations`, `ExamplesOptions`, `LintOptions`, `LoadOptions`, `HostDocument`, `EmbedOptions`, `FormatOptions`, `RedoclyFormatOptions`, `ConvertOptions`, `VerifyOptions`, `SpectralThen`, `SpectralRuleInfo` | one object per call; a new field's default reproduces the previous behaviour |
| **Extension point** (open string set: new values are minor) | `Family`, `Profile`, kind and label names, `RuleExplanation`'s `category`, `versions`, `writtenAs` | typed as known literals widened by `string & {}` (or `string`); exhaustive switches over them are not promised |
| **Extension point** (user-implemented input: new optional members and new accepted values are minor) | `KindsProvider`, `KindTree`, `KindMeta`, `KindProps`, `NameSource`, `TypeSource`, `RequiredSource`, `ScopeOp` | implemented by users: the engine may accept more, never require more |
| **Extension point** (result type: new optional members are minor) | `Result`, `LintResult`, `RelatedLocation` | made by the linter (hosts may also build them for the reporters) |

Namespaced additions: vendor labels (`redocly:…`) and, after 1.0, per-family adapter facts (`ctx.adapterFacts(family)`) are where vendor or format specifics go, without new top-level members.

### Closed sets

These unions are closed in 1.0. Where a caller reads them, a new value widens a returned type and needs a major version; where a caller only passes them (an accepted input), a new value is minor.

| Set | Read or passed | A new value |
|---|---|---|
| `Severity` (`error`, `warn`, `info`, `hint`), `SeverityNumber` (`0`–`3`), `Scope` (`request`, `response`, `null`), `Follow` | both | major |
| `Messages`' profile keys (`native`, `redocly`, `spectral`) | passed | minor (more keys accepted) |
| `ErrorCode` | read (`AspecLintError.code`) | major |
| `Fidelity`, `Route`, `ConvertDialect`, `VerificationCorpus`, `RuleConfigurationSource.kind` | read | major |
| `CompatMode`, `FormatName`, `RedoclyFormatName`, `SpectralCoreFunction`, `ConvertOptions.from` | passed | minor (`FORMAT_NAMES` and `REDOCLY_FORMAT_NAMES` list the new value) |
| `NameSource`, `TypeSource`, `RequiredSource`, `ScopeOp` | passed (in a provider) | minor |

## Prereleases

The first publication is `0.1.0` on the dist-tag `latest`. Until 1.0, a breaking change raises the minor version and anything else the patch version. Prerelease versions (such as `1.0.0-rc.1`) are published on the dist-tag `next`; a final version is the same code promoted after a smoke test of the published tarballs.

## Deprecation

A public member is deprecated in a minor version and removed no earlier than the next major (§16.4.8 rule 5):

1. Its type comment gets `/** @deprecated Use X instead; removed in N.0. */` (editors strike it through; the API report shows the change).
2. At run time it warns once: `deprecate({ code, message }, subject)` of `src/core` emits a Node `DeprecationWarning` with a stable code `ASPEC_LINT_DEP<nnnn>` (never reused), once per process and subject. `node --no-deprecation` silences it, `--throw-deprecation` makes it an error; in a browser nothing is printed.
3. A deprecated **rule field** goes into the table `RULE_FIELD_DEPRECATIONS` (core `deprecation.ts`): `defineRule` then warns once per rule that uses it, naming the rule (one load-time warning naming the rule module). The table is empty in 1.0.
4. The old member keeps working (an alias, or the field mapped to its replacement) until the major; the CHANGELOG lists it under "Deprecated", and the major removes it under "Breaking".

## The compatibility suite

`packages/api-check` (a private workspace package) checks what is published, on the packed tarballs extracted outside `node_modules`, offline. Every entry of both packages is enforced: a failure, or an unreviewed difference of an API report, fails the suite.

| Check | What it proves |
|---|---|
| API reports (`packages/api-check/reports/<package>/<entry>.api.md`, API Extractor) | the exact public surface of each entry; a diff shows every added, removed or changed member and every unexported type a signature uses |
| package checks (publint strict, arethetypeswrong, own `exports` check) | `exports` exposes exactly the public entries, every target is shipped, types resolve per entry under Node16 and bundler resolution, no development condition is published |
| `@internal` stripping | no published declaration keeps an `@internal` member |
| type tests (`packages/api-check/type-tests/*.ts`) | what `defineRule` infers (options, state, visitor types), the provider contract, the library entries, the converter's TypeScript output, `@api-spec/jv`; and with `@ts-expect-error` what must stay rejected or internal. Compiled with TypeScript 5.4 and 7.0, Node16 and bundler resolution |
| consumer fixture (`packages/api-check/fixtures/consumer`) | a third-party package (a rule module, a kind provider with its rule module, `@api-spec/jv` use, a `lint` run) installed from the tarballs, type-checked with both compilers, run, and its output compared with `expected.json` |
| contract tests (`packages/lint/src/contract.test.ts`) | the semantics: node-view members and path spaces, fresh path arrays, `once`, the order of visitors and `finalize`, the report mapping (`path`, `at`, `onKey`, `from: "site"`, `related`, severity), messages, options and state, provider registration and lookup, `node.version` from the document |

Run it:

```sh
pnpm --filter @api-spec/jv build && pnpm --filter @api-spec/lint build   # the suite packs the built packages (jv first)
pnpm --filter @api-spec/api-check check                               # every check above but the contract tests
pnpm --filter @api-spec/lint exec vp test run src/contract.test.ts   # the contract tests
pnpm verify                                                         # everything, at the repository root
```

After an intended API change, `pnpm --filter @api-spec/api-check check:update` rewrites the reports and the consumer's `expected.json`; review the diff: a removed or changed member of a public entry needs a major version (and a "Breaking" CHANGELOG entry), an added one a minor version.

## After 1.0

Additive, planned as minor versions: `ctx.validate` (JSON Schema validation from a rule), `options.schema` (a rule's options checked at load), strict views (`ASPEC_STRICT_VIEWS=1`: a fresh frozen view per call in tests), typed message ids (a defaulted third type parameter `M extends string = string` of `RuleDefinition`, source-compatible), `ctx.adapterFacts` (after its own review: publishing it freezes the GraphQL syntax tree), a configuration key that loads kind providers for the command line, and Redocly plugin rules.
