# Public API review and freeze (stage TF)

The review of everything `@api-spec/lint` and `@api-spec/jv` export, against design chapter 16 §16.4.8 (frozen list, internal list, extension points, compatibility suite) and the owner's decision that the rule API is semver-stable from the first release (TR-38). Started on 2026-12-05 from the packed tarballs (`packages/api-check`, API Extractor reports in `packages/api-check/reports/`), so it shows exactly what a consumer gets; **closed on 2026-12-06** with the surface frozen for `1.0.0-rc.1`. This is the final record: every finding below is resolved, decided or deferred, with how and why. The resulting contract is documented in [the API reference](reference/README.md); what each class promises and the semver rules are in [stability](reference/stability.md).

TF commits: b53df39, 12fef76, bc2b706 (`@api-spec/jv`), b50d7cf, a278798, 7cdf024 (`/kinds`), e37c944 (`/rule`), 9263b7c (product entries, the suite enforced), 5ffd288 (doc comments, extension points, the last forgotten exports), 7400a4c, 2a5bb18, 8762478 (versions, changelogs, publishing), and the reference docs. Decisions are numbered D-156 to D-176 in [DECISIONS.md](../DECISIONS.md).

Classes: **frozen** (public, semver: removal or an incompatible change needs a major), **product** (public product surface under the same semver, §16.4.8 "library entries"), **follows Spectral** (`/compat`'s facades: Spectral 6's shape, no promise of our own beyond it), **internal** (no guarantee; not reachable through `exports`, or `@internal` and stripped from the published types).

## 1. Inventory (final)

Counts from the API reports at the freeze (a class declaration counts as a value). "Before" is the inventory of 2026-12-05.

| Entry | Exports (before) | Values | Types | Unexported types reachable (before) | Undocumented (before) | Class | Suite |
|---|---|---|---|---|---|---|---|
| `@api-spec/lint/rule` | 27 (29) | 1 | 26 | 0 (5) | 0 (46) | frozen | enforced |
| `@api-spec/lint/kinds` | 12 (14) | 2 | 10 | 0 (0) | 0 (11) | frozen | enforced |
| `@api-spec/lint` (`.`) | 36 (61) | 7 | 29 | 0 (22) | 0 (73) | product | enforced |
| `@api-spec/lint/embed` | 31 (28) | 8 | 23 | 0 (10) | 0 (30) | product | enforced |
| `@api-spec/lint/convert` | 27 (0) | 2 | 25 | 0 (–) | 0 (–) | product | enforced |
| `@api-spec/lint/compat` | 46 (20) | 19 | 27 | 24 (26) | 0 (21) | follows Spectral; converter helpers frozen | enforced |
| `@api-spec/lint/reporters` | 14 (6) | 3 | 11 | 0 (2) | 0 (1) | product | enforced |
| `@api-spec/lint/reporters/redocly` | 17 (13) | 4 | 13 | 0 (2) | 0 (10) | product | enforced |
| `@api-spec/lint/cli` | 12 (8) | 2 | 10 | 0 (2) | 0 (8) | internal (the `@api-spec/cli` package's command module) | enforced (reviewed) |
| `@api-spec/lint/worker` | removed (0) | – | – | – | – | removed from `exports` | – |
| `@api-spec/jv` (`.`) | 19 (25) | 6 | 13 | 0 (13) | 0 (34) | frozen | enforced |
| `@api-spec/jv/examples` | 20 (35) | 5 | 15 | 0 (4) | 0 (37) | frozen | enforced |
| `@api-spec/jv/internal` | 37 (new) | 17 | 20 | 0 | 0 | internal (no compatibility guarantee) | enforced (reviewed) |

Entries grew where they now export the types their signatures use (the result types in `/embed`, `/convert` and the reporters; the rule types the converter helpers' `Visitor` names in `/compat`): the same declarations as the entry that owns them, re-exported so that no public signature names an unexported type. The 24 names `/compat` still leaves unexported are deliberate (§5).

## 2. `@api-spec/lint/rule` (frozen)

Final: `defineRule`; `ExamplesOptions`, `Family`, `FileLocation`, `Follow`, `JsonPath`, `Messages`, `NodeFilter`, `NodeView`, `Options`, `ParentView`, `PathNode`, `PathTree`, `Position`, `Profile`, `Range`, `RefView`, `Report`, `ReportPlace`, `RuleContext`, `RuleDefinition`, `RuleLocations`, `Scope`, `Segment`, `Severity`, `Suggestion`, `Visitor` (1 value, 26 types; the review's proposal counted the same list as "25 types").

| Finding | Outcome |
|---|---|
| `SeverityLabel` should be `Severity` (§16.4.8) | **resolved** (e37c944): `Severity` is the authored label |
| numeric `Severity`, `SeverityName`, `LintResult`, `Location`, `RelatedLocation` are result types | **resolved** (e37c944): moved to the library entries; the numeric severity is `SeverityNumber`; `SeverityName` (a leak of an internal constant) is gone (D-163) |
| `RuleLocations`, `FileLocation`, `ExamplesOptions` reachable but unexported | **resolved** (e37c944): public |
| `RuleContext.bundle`, `BundleFacts` | **resolved**: `@internal`, stripped |
| `RuleContext.adapterFacts` would freeze the GraphQL syntax tree | **decided** (D-164): internal for 1.0 (built-in graphql-eslint rules only); published in a later minor after its own review |
| Contract gap 1: `node.version` followed the ruleset's formats | **resolved** (a278798, D-162): every document is walked with its own kind tree; the contract test now declares only `oas3` |
| Contract gap 2: `onKey`, `from`, `related` need `locations` | **decided** (D-165): they stay opt-in, documented on `Report`, `ReportPlace` and `RuleDefinition.locations`. Making them unconditional would change results of rules that pass them without opting in (Spectral-profile rules keep the value's range: vendor parity) and moves the pipeline's cost to rules that do not ask |
| Contract gap 3: `options.defaults` not applied by the engine | **resolved**: the configuration merges them (rule modules in `aspec-lint.yaml` since T5: `options` merged over `options.defaults`); documented on `RuleDefinition.options` and in the reference |
| Contract gap 4: `examples?`, `adapterFacts?` optional | **resolved** (e37c944, D-164): `examples` is required (wrapping contexts forward it); `adapterFacts` is internal |
| Contract gap 5: `ctx.validate`, `options.schema`, strict views, typed message ids | **deferred** (D-166): additive after 1.0; typed message ids as a defaulted third type parameter `M extends string = string` (source-compatible, minor) |
| Contract gap 6: spec drift in chapter 16 (`scoped(kind, create)` is the `scope` field; `/structure`, `defineStructure`, `registerStructure` are `/kinds`, `defineKinds`, `registerKinds`; the converter helpers' entry) | **open in the design** (not in this repository): the reference documents the implemented names; the design text is to be updated by its owner |
| Report places under `follow: "resolved"` | **documented**: a report's `path` is below the visited node's written place and `at` is a written path (the space of `node.writtenPath`), as the engine maps them; for kind targets and `follow: "written"` that is also `node.path`'s space. §16.4.4 says "`at` in the same path space as `node.path`"; the design text is to follow the implementation |

## 3. `@api-spec/lint/kinds` (frozen)

Final: `defineKinds`, `registerKinds`; `Family`, `KindMeta`, `KindNode`, `KindProps`, `KindsProvider`, `KindTree`, `NameSource`, `RequiredSource`, `ScopeOp`, `TypeSource` (2 values, 10 types; `Family` is the declaration `/rule` publishes).

| Finding | Outcome |
|---|---|
| 1. `registerKinds` had no effect on a lint run | **resolved** (a278798, 7cdf024, D-161): a document of no built-in family is offered to the registered providers in registration order, the first that detects it decides, built-in families always win; it is recognized (no `unrecognized-format`) only when a rule of the run targets the provider's family; Spectral rules unchanged. The consumer fixture lints an Overlay document from the packed tarball |
| 2. A provider built `KindTree.kinds`, `id`, `family`, `prefix` by hand | **resolved** (b50d7cf, D-160): `tree(version)` returns `{ version, revision, root }`; the engine derives the rest once per provider and version and rejects a kind without the provider's prefix |
| 3. `FormatFamily` (closed detection-layer set) | **resolved**: removed from the entry; `KindsProvider.family` is the open `Family` |
| 4. `DynamicLabels` are built-in OpenAPI mechanics | **resolved**: internal |
| 5. Built-in property sources mixed with generic ones | **resolved**: the generic subset is public (`key`, `member`, `infoTitle`, `value`; `schema`, `enum`, `literal`; `member`, `parentList`), the built-in ones stay in an internal superset |
| 6. `Scope` declared twice | **resolved**: declared once (with the kind trees), published by `/rule` |
| Limits found while documenting | **recorded** (reference "kinds"): registration is per process, so worker processes of `lintFiles` (`workers` above 1) do not see providers; no `aspec-lint.yaml` key loads a provider, so the command line knows only built-in formats. Both are additive after 1.0 |

## 4. `@api-spec/jv` and `@api-spec/jv/examples` (frozen)

| Finding | Outcome |
|---|---|
| Helpers only `@api-spec/lint` needs were exported by the frozen entries | **resolved** (b53df39, D-156): `@api-spec/jv/internal` holds the 21 Spectral-kernel helpers and `detectDialect` (with the public types their signatures use: 37 exports), documented as having no compatibility guarantee; `@api-spec/lint` depends on the exact jv version. `.` has 19 exports (the proposal's 17 plus `Segment` and `Scope`), `/examples` 20 |
| Leaks: the compiled schema node, `DocumentValidator.compiler`/`resources`, `PreparedSchema`'s constructor and `replay`, `Segment`; in `/examples` `AjvError`, `DialectName`, `SchemaResult`, `SchemaValidator` | **resolved** (12fef76, D-157): `SchemaNode` and `PreparedSchema` are opaque handles (members and constructors `@internal`, `SchemaNode` nominal through a private brand), `compiler`/`resources` internal, `Segment` and `JsonPath` exported; 0 leaks, 0 undocumented |
| Naming: two `Scope` types (jv's `"none" \| "request" \| "response"`, lint's `"request" \| "response" \| null`) | **resolved** (12fef76, D-158): `Scope` is `"request" \| "response" \| null` in both jv entries, lint's; `node.scope` feeds `validateSite` and `DocumentValidator.check` without a mapping |
| `detectDialect` public or not | **decided** (D-159): not public. `SchemaValidator` applies it for `dialect: "auto"`; it answers spectral-formats' Ajv instance name, not a `DialectName`; adding it later is minor, removing it would be major |

## 5. Product entries

**`.`** (9263b7c, D-167, D-168, D-169):

| Finding | Outcome |
|---|---|
| Remove `FastLintError`, `defaultRulesetNotes`, `redoclyApiAlias`, `redoclyLocator`/`RedoclyLocate`/`LineCol`, `clearRulesetCache`, `ENGINES`/`isEngine`/`EngineChoice` | **resolved**: removed, with `configReport` and `COMPAT_MODES`/`isCompatMode`; `LintOptions.engine` is `@internal` (`--engine` is a command-line escape hatch) |
| The embedding functions exported from both `.` and `/embed` | **resolved**: `/embed` only |
| `Ruleset` (the IR) accepted by `RulesetInput`, returned by `LoadedRuleset.forSource`/`forProto` | **resolved**: `LoadedRuleset` is an opaque handle (`source`, `files`, `notes`), `RulesetInput = string \| LoadedRuleset`; internal callers wrap a compiled ruleset with `asLoaded` |
| Leaks (`ParsedDocument`, `Format`, `Rule`, `Catalog`, `LoaderIO`, …) | **resolved**: 0. `LoadOptions` keeps `allowRemote`, `ignoreRuleProperties`, `compat`; the parsed-document input is internal (an `@internal` overload of `Linter.lint`); `explain` returns public view types (`Explanation`, `RuleExplanation`, `RuleOption`, `RuleConfigurationSource`) while the CLI's catalog data stays internal |
| Node's types in the published declarations | **resolved** (D-169): `AbortSignalLike` and `TextEncoding` are declared by core; `.` and `/embed` compile on TypeScript 5.4 without `@types/node` |
| fast-lint leftovers in published comments | **resolved** for `.`, `/embed`, `/rule`, `/kinds` (5ffd288); one remains in `/compat`'s `Spectral` class comment and its `run` error message ("fast-lint's own API"), to rename with the next change of `compat/src/core.ts` |

**`/embed`**: leaks (`ParsedDocument`, `Ruleset`, `LoadOptions`, `CompatMode`, `EngineChoice`, the result types, `SuppressionDirective`) **resolved**: it exports the types its signatures use (31 exports, 0 leaks).

**`/compat`**: **decided** (D-172): the converter helpers `hosted`, `spectralKernel` and `HostedFunction`, `SpectralThen`, `SpectralRuleInfo`, `SpectralCoreFunction` are frozen and stay in `/compat` (the review's open owner question; decided by the coordinator's earlier ruling that they are not in `/rule`, and freezing them in `/compat` keeps `/rule` small). The rest follows Spectral 6's API. The helpers' `Visitor` and the rule types it names are re-exported (the same declarations as `/rule`'s), and `Format`, `JsonPath`, `Segment` under Spectral's names (5ffd288). The 24 names left unexported are deliberate: the facade's own shapes of Spectral types Spectral names differently (`Parser`, `ParserResult`, `RuleFunction`, `FunctionContext`, `FunctionOutput`), whose names would be a promise of our own, and functions reached as members of the facade objects (`spectralParsers.parseYaml`, `spectralRuntime.printPath`, …), which is how the module hook serves them.

**`/reporters`**: the leaked `LintResult` and numeric severity **resolved**: exported (the library's declarations). **`/reporters/redocly`**: `lintSummary`, `validatedLine`, `validatingLine`, `ApiLine` **resolved**: internal; `RedoclyPositions` stays public (the `locate` option names it) (D-170).

**`/cli`**: **decided** (D-170): internal (`run`, `processIO`, `CliIO`, `RunHooks`), kept as an entry because the `@api-spec/cli` package imports it; documented as unsupported; its report is enforced so changes are reviewed. `processIO(proc: NodeJS.Process)` still needs Node's types, which only the `@api-spec/cli` package uses.

**`/worker`**: **resolved** (D-170): removed from `exports` (the pool spawns `./worker.mjs` by URL).

**`/convert`**: landed in T5 (`convert`, `verify`); product; exports the result and ruleset types its signatures use (27 exports, 0 leaks).

## 6. Compatibility suite

`packages/api-check` (private workspace package, run by `pnpm verify` at the monorepo root after both packages build):

| Check | Tool | Why this tool |
|---|---|---|
| API report per entry (`reports/<package>/<entry>.api.md`) | API Extractor 7.60 | the standard; it analyses the published `.d.mts` with its own bundled TypeScript 6.0 (TypeScript 7 has no compiler API, but its declaration emit is the same syntax), reports forgotten exports and undocumented members. Hashed chunk names are normalized out of the reports |
| Package checks | publint 0.3 (strict), arethetypeswrong 0.18 (ESM-only profile: Node16 from ESM and bundler), own `exports` check | publint for package.json, attw for type resolution per entry, plus what neither catches: the published `exports` map is exactly the public entries, every target is shipped, `types` first, no development condition (the `source` condition is dropped through `publishConfig.exports`) |
| `@internal` stripping | `stripInternal` in both packages' `tsconfig.json` and a check that no published `.d.mts` keeps `@internal` | no extra build step; the type tests and API Extractor's compile prove the stripped declarations still resolve |
| Type tests (`type-tests/`: `rule`, `kinds`, `lint`, `converted`, `jv`) | `expect-type` + `@ts-expect-error`, compiled with TypeScript 5.4 (lowest supported) and 7.0, Node16 and bundler resolution, `skipLibCheck` off | two compilers, real consumer resolution through `node_modules`, the published declarations checked too |
| Consumer fixture (`fixtures/consumer`) | a third-party package (rule modules, an Overlay kind provider with its rule module, `@api-spec/jv` use, `lint` runs) installed from the tarballs, type-checked with both compilers, run, output compared with `expected.json` | the packed tarballs extracted into `.work/node_modules` with their dependencies linked (no registry access) |
| Contract tests (`packages/lint/src/contract.test.ts`) | vitest, in `pnpm verify` | node view members and path spaces (written, followed for kinds, resolved), fresh path arrays, `once`, visitor and `finalize` order (TR-12), the report mapping (`path`, `at`, `onKey`, `from: "site"`, `related`, severity), messages, options and state; provider registration, lookup and `unrecognized-format`; `node.version` from the document |

**Mode: every entry of both packages is enforced** (9263b7c, D-171): a failing check or an unreviewed report diff fails the suite. The internal entries (`/cli`, `@api-spec/jv/internal`) are enforced too, so every change to them is reviewed, without a compatibility promise.

Commands: [stability](reference/stability.md#the-compatibility-suite). `pnpm --filter @api-spec/api-check check:update` accepts the current reports and consumer output: review the diff; a removed or changed member of a public entry needs a major version, an added one a minor.

## 7. Deprecation

Policy (§16.4.8 rule 5): a public member is deprecated in a minor and removed no earlier than the next major.

1. Mark it `/** @deprecated Use X instead; removed in N.0. */` in its type comment (editors strike it through; the API report shows the change).
2. At run time, warn once: `deprecate({ code, message }, subject)` from `@api-spec/lint-core` emits a Node `DeprecationWarning` with a stable code `ASPEC_LINT_DEP<nnnn>` (never reused), once per process and subject; `node --no-deprecation` silences it, `--throw-deprecation` makes it an error; in a browser nothing is printed.
3. A deprecated **rule field** goes into `RULE_FIELD_DEPRECATIONS` (core `deprecation.ts`): `defineRule` then warns once per rule that uses it, naming the rule ("one load-time warning naming the rule module"). The table is empty in 1.0; `defineRule` is the helper's one call site.
4. Keep the old member working (an alias, or the field mapped to its replacement) until the major; list it in the changelog's "Deprecated" section; remove it in the major with a "Breaking" entry.

## 8. Findings after the freeze

Found while documenting the frozen surface; none changes code in TF. Each is recorded in the reference with its consequence.

| Finding | State |
|---|---|
| `Profile` (`native`, `redocly`, `spectral`) and the profile keys of `Messages` were a closed set, while §16.4.8 rule 3 lists profile names among the open string sets | **resolved**: `Profile` is the open set `"native" \| "redocly" \| "spectral" \| (string & {})`; `ctx.message` gives the native wording for a profile without its own (an unknown one included). `Messages` keeps its three keys (accepting more keys later is a widened input: minor) |
| `ErrorCode`, `Fidelity`, `Route`, `ConvertDialect`, `VerificationCorpus`, `RuleConfigurationSource.kind` are closed sets callers read | **decided** for `ErrorCode` (5ffd288: closed, a new code is major); the others are documented as closed ([stability: closed sets](reference/stability.md#closed-sets)) |
| `/compat` still names fast-lint in the `Spectral` class comment and its `run` error | **open**: rename with the next change of `compat/src/core.ts` |

## 9. Decisions taken here

| # | Decision | Reason |
|---|---|---|
| 1 | API Extractor (not a home-grown report) on the published `.d.mts` | works with TypeScript 7 output through its bundled TypeScript 6 compiler API; gives forgotten-export (leak) and undocumented detection for free |
| 2 | The suite runs on the packed tarballs, extracted outside `node_modules` (API Extractor treats files under `node_modules` as external) and linked into `.work/node_modules` | checks what is published (`files`, `publishConfig`), offline |
| 3 | Lowest supported TypeScript 5.4 | every public entry's declarations compile on it under Node16 and bundler resolution; since D-169 no public entry needs Node's types (`@types/node` needs 5.6+), only the internal `/cli` |
| 4 | `stripInternal` in `tsconfig.json`, not a post-build rewrite | `vp pack`'s `tsgo` declaration emit honours it; no change to `vite.config.ts` |
| 5 | `publishConfig.exports` without `source` | the workspace keeps resolving sources; the published map names only shipped files |
| 6 | Deprecated rule fields warn from `defineRule` | it runs exactly once per rule at module load, which is where §16.4.8 puts the warning |
| 7 | `@api-spec/api-check` has no `vite-plus` dependency (type-checked scripts only) | vite-plus resolves publint and attw as optional peers, so adding it next to them installs a second vite-plus resolution |
| 8 | `@api-spec/jv/internal` for the helpers lint needs; lint pins jv exactly (D-156) | the frozen jv entries stay small; the pin makes the internal entry safe to change |
| 9 | Opaque handles: `SchemaNode`, `PreparedSchema`, `LoadedRuleset` (D-157, D-168) | every public use passes them back; their contents (compiled schemas, the IR) stay internal |
| 10 | One `Scope`: `"request" \| "response" \| null` in lint and jv (D-158) | `node.scope` feeds jv without a mapping |
| 11 | `detectDialect` internal (D-159) | Spectral's Ajv instance name is not a `DialectName`; adding later is minor |
| 12 | Reduced provider contract; the engine derives tree id, family, prefix, kind index (D-160) | providers give only what the engine cannot know |
| 13 | Registered providers take effect, built-ins win, registration order, first detection decides; `unrecognized-format` kept unless a rule targets the family (D-161) | an API without effect would be frozen untested (TR-39); Spectral parity for rulesets that do not know the format |
| 14 | Documents walked with their own kind tree (D-162) | `node.version` reflects the document |
| 15 | `/rule` at 1 value and 26 types; result types in the library entries (D-163) | §16.4.8's names; results are not part of writing a rule |
| 16 | `examples` required; `adapterFacts`, `bundle` internal (D-164) | no `undefined` the engine never gives; the GraphQL AST is reviewed before it is frozen |
| 17 | `onKey`, `from`, `related` opt-in through `locations` (D-165) | unconditional would change results (vendor parity) and cost where not asked |
| 18 | Typed message ids, `ctx.validate`, `options.schema`, strict views after 1.0 (D-166) | additive; a defaulted type parameter is source-compatible |
| 19 | Curated `.`; embedding only in `/embed`; engine choice internal (D-167) | §16.4.8's library entries; CLI internals are not API |
| 20 | No Node or DOM types in the published declarations (D-169) | browser hosts and TypeScript 5.4 |
| 21 | `/reporters*` curated, `/cli` internal, `/worker` removed (D-170) | the `aspec` command's needs are not a library API |
| 22 | Every entry enforced (D-171) | the product entries are frozen too |
| 23 | Converter helpers frozen in `/compat` (D-172) | `/rule` stays small; converted code keeps compiling |
| 24 | `NativeRule` stays the internal IR container; built-in rules are authored as `RuleDefinition`s (D-173) | it carries catalog metadata and the remaining v1 forms; replacing it gains no API |
| 25 | First publication `1.0.0-rc.1` on `next`, promoted unchanged to `1.0.0` (D-174) | a new scope and a frozen API: packaging defects surface on a prerelease |
| 26 | Reference docs with one marker per kind of extension point (D-175) | §16.4.8 asks for extension points marked in the docs |
