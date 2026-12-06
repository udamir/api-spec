# Public API review and freeze (stage TF)

Review of everything `@aspec/lint` and `@aspec/jv` export, against design chapter 16 §16.4.8 (frozen list, internal list, extension points, compatibility suite) and the owner's decision that the rule API is semver-stable from the first release (TR-38). Inventory taken on 2026-12-05 from the packed tarballs (`packages/api-check`, API Extractor reports in `packages/api-check/reports/`), so it shows exactly what a consumer gets. The review started during T4/T5; entries still in flux (`.`, `/embed`, `/convert`, `/compat`, `/reporters*`, `/cli`) are reviewed now and frozen when T5/T7 land.

Classes: **frozen** (public, semver: removal or an incompatible change needs a major), **product** (public product surface under the same semver, §16.4.8 "library entries"; may still change until T5/T7), **internal** (no guarantee; must not be reachable through `exports`, or `@internal` and stripped from the published types), **remove** (to remove before 1.0).

## 1. Inventory (today)

| Entry | Values | Types | Unexported types reachable (leaks) | Undocumented declarations or members | Class of the entry |
|---|---|---|---|---|---|
| `@aspec/lint/rule` | 1 | 28 | 5 | 46 | frozen |
| `@aspec/lint/kinds` | 2 | 12 | 0 | 11 | frozen |
| `@aspec/lint` (`.`) | 25 | 36 | 22 | 73 | product |
| `@aspec/lint/embed` | 8 | 20 | 10 | 30 | product |
| `@aspec/lint/convert` | 0 | 0 | 0 | 0 | product (empty until T5) |
| `@aspec/lint/compat` | 17 | 3 | 26 | 21 | product (follows Spectral's API) |
| `@aspec/lint/reporters` | 3 | 3 | 2 | 1 | product |
| `@aspec/lint/reporters/redocly` | 7 | 6 | 2 | 10 | product |
| `@aspec/lint/cli` | 6 | 2 | 2 | 8 | internal (aspec's command module) |
| `@aspec/lint/worker` | 0 | 0 | – | – | remove from `exports` |
| `@aspec/jv` (`.`) | 13 | 12 | 13 | 34 | frozen (enforced now) |
| `@aspec/jv/examples` | 13 | 22 | 4 | 37 | frozen (enforced now) |

"Leaks" are API Extractor's `ae-forgotten-export`: a type a public signature uses that the entry does not export, so a consumer can neither name it nor rely on it. The full per-entry lists are in the reports (`// Warning: (ae-forgotten-export)` lines).

## 2. `@aspec/lint/rule` (frozen)

Today: `defineRule`; `Family`, `Follow`, `JsonPath`, `LintResult`, `Location`, `Messages`, `NodeFilter`, `NodeView`, `Options`, `ParentView`, `PathNode`, `PathTree`, `Position`, `Profile`, `Range`, `RefView`, `RelatedLocation`, `Report`, `ReportPlace`, `RuleContext`, `RuleDefinition`, `Scope`, `Segment`, `Severity`, `SeverityLabel`, `SeverityName`, `Suggestion`, `Visitor`.

| Symbol | Class | Note |
|---|---|---|
| `defineRule` | frozen | now also the one place deprecated rule fields warn (§7) |
| `RuleDefinition`, `RuleContext`, `NodeView`, `ParentView`, `RefView`, `Report`, `ReportPlace`, `Visitor`, `NodeFilter`, `PathTree`, `PathNode`, `Messages`, `Options`, `Follow`, `Family`, `Scope`, `Profile`, `JsonPath`, `Segment`, `Range`, `Position`, `Suggestion` | frozen | `Range`/`Position` because `Report.range` uses them |
| `SeverityLabel` | frozen, **rename to `Severity`** | §16.4.8 names the authored severity `Severity` |
| `Severity` (numeric `0 \| 1 \| 2 \| 3`), `SeverityName`, `LintResult`, `Location`, `RelatedLocation` | **remove from `/rule`** | result types: they belong to `.`; `SeverityName` is `keyof typeof SEVERITY`, an internal constant (a leak) |
| `RuleLocations`, `FileLocation`, `ExamplesOptions` | **add (frozen)** | leaks: used by `RuleDefinition.locations`, `ReportPlace.location`, `RuleContext.examples` |
| `RuleContext.bundle`, `BundleFacts` | internal (stripped) | was a leak; `@internal` since T2, now stripped from the published types (`stripInternal`) |
| `RuleContext.adapterFacts`, `AdapterFacts` | **internal for 1.0** | a leak today; `AdapterFacts["graphapi"]` is the whole GraphQL syntax-tree type of TG. Freezing it freezes that AST. Keep it `@internal` (built-in graphql-eslint rules only) and publish it in a 1.x minor after its own review: a new member of a sealed interface is minor |

Leaks found (5 after stripping): `AdapterFacts`, `ExamplesOptions`, `FileLocation`, `RuleLocations`, `SEVERITY`. Before stripping also `BundleFacts`.

Contract gaps the contract tests (`packages/lint/src/contract.test.ts`) found or pin:

1. **`node.version` follows the ruleset's formats, not the document.** A ruleset that declares only `oas3` gets `oas3_2` on an OpenAPI 3.1 document (`treeKey(formats)` falls back to the newest tree). Built-in presets declare the minor formats, so they are not affected; third-party rules would be. Fix before 1.0: the version from the document's kind tree. The contract test declares `oas3_1`.
2. **`onKey`, `from` and `related` need the rule's `locations`** (`keys`, `related`); without them the result keeps the value's range and drops `from`/`related`. Now documented on `Report` and pinned; `RuleLocations` must therefore be public.
3. **`options.defaults` are not applied by the engine**: the configuration (loader, catalog) merges them. Now documented on `RuleDefinition`; T5's rule-module loading must do it.
4. **`examples?` and `adapterFacts?` are optional** only so that internal wrapping contexts need not forward them; a rule author must then handle `undefined` although the engine always provides `examples`. Make them required in the public type (internal wrappers use an internal type).
5. Not implemented yet, listed in §16.4: `ctx.validate`, `options.schema` (checked at load), strict views (`ASPEC_STRICT_VIEWS=1`), typed message ids for `ctx.message`. Each is additive (minor) except typed message ids, which adds a type parameter to `RuleDefinition`: decide before 1.0 (a defaulted third parameter `M extends string = string` keeps today's code compiling).
6. Spec drift to fix in chapter 16: `scoped(kind, create)` is the `scope` field; `/structure`, `defineStructure`, `registerStructure` are `/kinds`, `defineKinds`, `registerKinds` (naming decision 2026-12-05); the converter helpers `spectralKernel`, `hosted` arrived with the converter's TypeScript output, in `/compat` (see §5).

**Proposed frozen surface:** 1 value + 25 types (26 symbols): `defineRule`; `RuleDefinition`, `RuleContext`, `NodeView`, `ParentView`, `RefView`, `Report`, `ReportPlace`, `RuleLocations`, `FileLocation`, `ExamplesOptions`, `Visitor`, `NodeFilter`, `PathTree`, `PathNode`, `Messages`, `Options`, `Follow`, `Family`, `Scope`, `Profile`, `Severity` (the label), `JsonPath`, `Segment`, `Range`, `Position`, `Suggestion`. Plus `spectralKernel` and `hosted` when T5 lands them (§16.4.8 "converter helpers").

## 3. `@aspec/lint/kinds` (frozen)

Today: `defineKinds`, `registerKinds`; `DynamicLabels`, `FormatFamily`, `KindMeta`, `KindNode`, `KindProps`, `KindsProvider`, `KindTree`, `NameSource`, `RequiredSource`, `Scope`, `ScopeOp`, `TypeSource`.

Findings:

1. **`registerKinds` has no effect on a lint run.** `kindsFor` (the registry lookup) is used by no engine code; a registered provider's family is never walked. Either wire it (the engine picks the registered provider's tree for a document of no built-in family) before 1.0, or ship `/kinds` with 1.1. Freezing an API whose effect is untested is the risk TR-39 warns about. The contract tests pin only the registry semantics (names, taken families and prefixes).
2. **A provider must build `KindTree.kinds` (the kind → labels index), `id`, `family` and `prefix` by hand**, duplicating the provider's own fields; `kindsOf` that builds the index is internal. Proposal: `tree(version)` returns `{ version, revision, root }`; the engine derives the index and the id.
3. `FormatFamily` (`"json-schema"`, `"unknown"`, a closed set) is the detection layer's type: remove from `/kinds`; `KindsProvider.family` is a `Family` (open set, from `/rule`).
4. `DynamicLabels` (`enumLike`, `ioByScope`, `tagService`) are built-in OpenAPI mechanics: `@internal` (strip `KindMeta.dynamicLabels`).
5. `NameSource`, `TypeSource`, `RequiredSource` mix generic sources (`key`, `member`, `value`) with built-in ones (`protoTitle`, `protoField`, `protoMethodMessage`, `workflowId`, `stepId`, `operationId`). Publish the generic subset; the built-in ones stay in an internal superset.
6. `Scope` is declared twice (here and in `/rule`, same shape): one declaration, re-exported.

**Proposed frozen surface:** 2 values + 8 types (10 symbols): `defineKinds`, `registerKinds`; `KindsProvider`, `KindTree` (reduced), `KindNode`, `KindMeta`, `KindProps`, `NameSource`, `TypeSource`, `RequiredSource`, `ScopeOp` — with `Scope` and `Family` from `/rule` (counted there). Enforced now as it is, so every one of these changes shows as a reviewed report diff.

## 4. `@aspec/jv` and `@aspec/jv/examples` (frozen, enforced now)

`@aspec/lint` depends on `@aspec/jv` at run time (not bundled), so everything lint imports from jv must be exported by jv. That is why jv exports Spectral-kernel helpers no other consumer needs. Proposal: a third entry **`@aspec/jv/internal`** (documented unsupported; `@aspec/lint` pins the exact jv version, which pnpm's `workspace:*` already writes on publish) for: `extractDraftVersion`, `resolveDialect`, `issueResults`, `plainResults`, `schemaResults`, `rewriteNullable` (from `.`) and `oasExampleResults`, `OasExampleCall`, `scopeKey`, `ExampleOptions`, `oasSchemaResults`, `standaloneHost`, `OasSchemaCall`, `SpectralHost`, `SpectralPlan`, `messageExampleResults`, `payloadExampleResults`, `schemaExampleResults`, `SchemaFragment`, `redoclyProblem`, `ExampleProblem` (from `/examples`).

Leaks: `.`: the whole compiled-schema node (`SchemaNode` exposes `AnyKw`, `ArrKw`, `NumKw`, `ObjKw`, `StrKw`, `ErrorMessageKw`, `NodeSource`, `Raw`), `DocumentValidator.compiler`/`resources` (`Compiler`, `Resources`), `PreparedSchema`'s constructor and `replay` (`PreparationIssues`, `Programs`), `Segment`. `/examples`: `AjvError`, `DialectName`, `SchemaResult`, `SchemaValidator`. Proposal: `SchemaNode` and `PreparedSchema` become opaque handles (members `@internal`, constructors `@internal`), `DocumentValidator.compiler`/`resources` `@internal`, `Segment`/`JsonPath` exported.

Naming: jv's `Scope` is `"none" | "request" | "response"`, lint's is `"request" | "response" | null`; `ctx.examples` callers map one to the other. Pick one before the freeze (recommendation: lint's, since `node.scope` feeds it).

**Proposed frozen surface:** `.` 4 values + 13 types (17): `SchemaValidator`, `DocumentValidator`, `betterAjvErrors`, `equal`; `SchemaValidatorOptions`, `StandaloneCheck`, `PreparedSchema` (opaque), `DocumentValidatorOptions`, `SchemaNode` (opaque), `CheckOptions`, `CheckResult`, `SchemaFunctionOptions`, `SchemaResult`, `AjvError`, `CompileIssue`, `DialectName`, `BetterError` (`detectDialect` stays: +1 if the owner wants dialect detection public). `/examples` 5 values + 15 types (20): `exampleValidator`, `validateExample`, `exampleSites`, `schemaPositions`, `holdsExamples`; `ExampleValidator`, `ExampleValidatorOptions`, `ValidateExampleOptions`, `ExampleItem`, `ExampleMember`, `ExampleResult`, `ExampleSite`, `ExampleVersion`, `SchemaPosition`, `Semantics`, `SiteKind`, `Scope`, `JsonPath`, `Segment`, `Suggestion`.

## 5. Product entries (report-only until T5/T7)

**`.`** (25 values, 36 types). Spec: `lint`, `createLinter`, `loadRuleset`, `explain`. Findings:

- Remove: `FastLintError` (value and type; fast-lint was never published, so the alias protects no one), `defaultRulesetNotes`, `redoclyApiAlias`, `redoclyLocator`/`RedoclyLocate`/`LineCol` (CLI internals), `clearRulesetCache` (or keep as a documented cache control), `ENGINES`/`isEngine`/`EngineChoice` after T7 (the model engine goes; `--engine` is an escape hatch, not API).
- The embedding functions are exported from both `.` and `/embed` (`lintDocument`, `lintOperation`, `operationEntries`, `operationMap`, `referencedPointers`, `countResults`, `resultsUnder`, `summarize`): keep them in `/embed` only.
- `Ruleset` (the IR: rules with `SpectralRule`/`NativeRule`, compiled `given`s) is exported and accepted by `RulesetInput`; `LoadedRuleset.forSource`/`forProto` return it. §16.4.8 lists the IR as internal. Make `LoadedRuleset` an opaque handle and drop `Ruleset` from `RulesetInput`.
- Leaks: `ParsedDocument` (`LintInput.document`), `Format`, `Rule`, `Catalog`, `Decision`, `ImplementationProvider`, `LocationOverride`, `ParserOptions`, `LoaderIO`, `NativeOption`, `RuleDescription`, `Setting`, `Vendor`, `Version`, `Dialect`, `SuppressionDirective` and the location types.
- fast-lint leftovers in the published comments: "Public API of `fast-lint`", "Public types of the `fast-lint` library", `LintOptions.cache` ("…, fast-lint and Node are unchanged"), `LintOptions.compat` (`fast-lint.yaml`: native); the old names stay accepted at run time (A0), the docs should say `aspec-lint.yaml`/`aspec lint`.

**`/embed`**: product; leaks `ParsedDocument`, `Ruleset`, `LoadedRuleset`, `LoadOptions`, `CompatMode`, `EngineChoice`, `JsonPath`, `LintResult`, `Location`, `SuppressionDirective` (the entry re-exports functions without their parameter types).

**`/compat`**: follows Spectral's API (§16.4.8), so its shape is Spectral's; its 26 leaks are Spectral facade internals (`Parser`, `RuleFunction`, `FunctionContext`, the `@stoplight/json` helpers). Snapshot kept report-only; no freeze of our own beyond "what Spectral 6 exposes". Since the converter's TypeScript output (2026-12-06) it also exports the converter helpers `hosted(fn, then, info)` and `spectralKernel(name, then, info)` with their types `HostedFunction`, `SpectralThen`, `SpectralRuleInfo`, `SpectralCoreFunction`: they host Spectral functions, so they sit with the facades, and `@aspec/lint/rule` stays as frozen (the converted modules import `defineRule` and `PathTree` from `/rule`, the helpers from `/compat`). **Owner decision open:** §16.4.8 lists the converter helpers among the frozen members, without naming their entry; freezing them means freezing these four types with `/compat`'s two functions (moving them to `/rule` would widen the frozen entry instead). The module hook serves `@aspec/lint/rule` and `@aspec/lint/compat` to rule modules as facades of the running linter.

**`/reporters`** (6) is fine; `LintResult` and the numeric `Severity` are leaks (export them, or reference `.`'s). **`/reporters/redocly`**: `lintSummary`, `validatedLine`, `validatingLine`, `ApiLine`, `RedoclyPositions` are CLI line builders: internal.

**`/cli`**: the `aspec` package's command module (`run`, `processIO`, exit codes). Internal: keep the entry (the `aspec` package imports it) but documented as unsupported; `processIO(proc: NodeJS.Process)` requires Node's types in any consumer.

**`/worker`**: the pool spawns `new URL("./worker.mjs", import.meta.url)` and never resolves the specifier, so the `exports` entry is unnecessary: remove it (§16.4.8 lists it as internal).

**`/convert`**: empty until T5 (`convert`, `verify`; the converter helpers go to `/rule`).

## 6. Compatibility suite (built in TF)

`packages/api-check` (private workspace package, run by `pnpm verify` at the monorepo root after both packages build):

| Check | Tool | Why this tool |
|---|---|---|
| API report per entry (`reports/<package>/<entry>.api.md`) | API Extractor 7.60 | the standard; it analyses the published `.d.mts` with its own bundled TypeScript 6.0 (TypeScript 7 has no compiler API, but its declaration emit is the same syntax), reports forgotten exports (the leak list above) and undocumented members. Hashed chunk names are normalized out of the reports |
| Package checks | publint 0.3 (strict), arethetypeswrong 0.18 (ESM-only profile: Node16 from ESM and bundler; CommonJS and node10 are unsupported by design), own `exports` check | publint for package.json, attw for type resolution per entry, plus what neither catches: the published `exports` map is exactly the public entries, every target is shipped, `types` first, no development condition. That last check found that the published map carried the workspace's `source` condition pointing at unshipped `src/*.ts` (a consumer with `customConditions: ["source"]`, common in Vite monorepos, would fail to resolve); fixed with `publishConfig.exports` |
| `@internal` stripping | `stripInternal` in both packages' `tsconfig.json` (the `tsgo` declaration emit of `vp pack` reads it) and a check that no published `.d.mts` keeps `@internal` | no extra build step; the type tests and API Extractor's compile prove the stripped declarations still resolve |
| Type tests (`type-tests/`) | `expect-type` + `@ts-expect-error`, compiled with TypeScript 5.4 (lowest supported) and 7.0 (current), Node16 and bundler resolution, `skipLibCheck` off | plain `tsc` rather than `vitest --typecheck`: two compilers, real consumer resolution through `node_modules`, the published declarations checked too |
| Consumer fixture (`fixtures/consumer`) | a third-party package (rule module, kind provider, jv use, a `lint` run) installed from the tarballs, type-checked with both compilers, run, output compared with `expected.json` | the packed tarballs extracted into `.work/node_modules` with their dependencies linked to the workspace's copies (no registry access) |
| Contract tests (`packages/lint/src/contract.test.ts`) | vitest, in `pnpm verify` | node view members and path spaces (written, followed for kinds, resolved), fresh path arrays, `once`, visitor and `finalize` order (TR-12), the report mapping (`path`, `at`, `onKey`, `from: "site"`, `related`, severity), messages, options and state; the kinds registry |

Mode per entry (`packages/api-check/entries.ts`): **enforced now**: `@aspec/jv` (`.`, `/examples`, package checks), `@aspec/lint/rule`, `@aspec/lint/kinds`, the type tests, the `@internal` check, the consumer's type check and its `rule`/`kinds`/`jv` output. **Report-only** (printed as `note`, never failing): the API reports and checks of `.`, `/embed`, `/convert`, `/compat`, `/reporters`, `/reporters/redocly`, `/cli`, `/worker`, lint's package-level publint messages and the consumer's `lint()` output; they switch to `enforce` when T5 (`/convert`, rule modules in `aspec-lint.yaml`) and T7 (engine choice, the model) land.

Commands: `pnpm --filter @aspec/api-check check` (after `pnpm -r build`); `pnpm --filter @aspec/api-check check:update` accepts the current reports and consumer output — review the diff: a removed or changed member of an enforced entry needs a major version, an added one a minor.

## 7. Deprecation

Policy (§16.4.8 rule 5): a public member is deprecated in a minor and removed no earlier than the next major.

1. Mark it `/** @deprecated Use X instead; removed in N.0. */` in its type comment (editors strike it through; the API report shows the change).
2. At run time, warn once: `deprecate({ code, message }, subject)` from `@aspec/lint-core` emits a Node `DeprecationWarning` with a stable code `ASPEC_LINT_DEP<nnnn>` (never reused), once per process and subject; `node --no-deprecation` silences it, `--throw-deprecation` makes it an error; in a browser nothing is printed.
3. A deprecated **rule field** goes into `RULE_FIELD_DEPRECATIONS` (core `deprecation.ts`): `defineRule` then warns once per rule that uses it, naming the rule ("one load-time warning naming the rule module"). The table is empty today; `defineRule` is the helper's one call site.
4. Keep the old member working (an alias, or the field mapped to its replacement) until the major; list it in the changelog's "Deprecated" section; remove it in the major with a "Breaking" entry.

## 8. Decisions taken here

| # | Decision | Reason |
|---|---|---|
| 1 | API Extractor (not a home-grown report) on the published `.d.mts` | works with TypeScript 7 output through its bundled TypeScript 6 compiler API; gives forgotten-export (leak) and undocumented detection for free |
| 2 | The suite runs on the packed tarballs, extracted outside `node_modules` (API Extractor treats files under `node_modules` as external) and linked into `.work/node_modules` | checks what is published (`files`, `publishConfig`), offline |
| 3 | Lowest supported TypeScript 5.4 | the frozen entries' declarations compile on it under Node16 and bundler resolution; Node's own types (`@types/node` 26) need 5.6+, so the entries that mention Node types (`.`, `/cli`) need it too |
| 4 | `stripInternal` in `tsconfig.json`, not a post-build rewrite | `vp pack`'s `tsgo` declaration emit honours it; no change to `vite.config.ts` |
| 5 | `publishConfig.exports` without `source` | the workspace keeps resolving sources; the published map names only shipped files |
| 6 | Deprecated rule fields warn from `defineRule` | it runs exactly once per rule at module load, which is where §16.4.8 puts the warning |
| 7 | `@aspec/api-check` has no `vite-plus` dependency (type-checked scripts only) | vite-plus resolves publint and attw as optional peers, so adding it next to them installs a second vite-plus resolution |
