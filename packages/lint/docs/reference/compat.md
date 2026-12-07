# `@api-spec/lint/compat`: Spectral's API and the converter helpers

Two things in one entry ([stability](stability.md)):

1. **Spectral's API, reproduced**: the `@stoplight/spectral-*` and `@stoplight/types` facades that JavaScript and TypeScript rulesets and custom functions import. Their shape **follows Spectral 6's API** (the packages Spectral CLI 6.17.1 ships): aspec lint promises what Spectral promises for these members and adds no guarantee of its own beyond it; a member Spectral changes in a way rulesets notice is followed in a major version of aspec lint.
2. **The converter helpers** `hosted` and `spectralKernel` with their types `HostedFunction`, `SpectralThen`, `SpectralRuleInfo`, `SpectralCoreFunction`: **frozen** from 1.0, like `@api-spec/lint/rule`, because `aspec lint convert --emit ts` writes calls to them into users' repositories.

Exports (46 symbols):

- the Spectral facades (21): `Spectral`, `Document`, `Ruleset`, `RulesetValidationError`, `Formats`, `createRulesetFunction`, `spectralCore`, `spectralFunctions`, `spectralFormats`, `spectralRulesets`, `spectralParsers`, `spectralRuntime`, `stoplightTypes`, `Json`, `Yaml`, `spectralModules`, `installSpectralHooks`; types `RulesetFunctionSpec`, `RulesetFunctionImplementation`, `InstallOptions`, `Format` (Spectral's name);
- the converter helpers (6, frozen): `hosted`, `spectralKernel`; types `HostedFunction`, `SpectralThen`, `SpectralRuleInfo`, `SpectralCoreFunction`;
- the rule types the helpers' `Visitor` names (19): `Visitor`, `NodeView`, `ParentView`, `RefView`, `RuleContext`, `Report`, `ReportPlace`, `ExamplesOptions`, `FileLocation`, `Options`, `Profile`, `Family`, `Scope`, `Severity`, `JsonPath`, `Segment`, `Range`, `Position`, `Suggestion`: the same declarations `@api-spec/lint/rule` exports (frozen there), re-exported so the helpers' signatures name only exported types.

## You rarely import this entry

A ruleset or custom function imports Spectral's own package names, and aspec lint's module hook maps them to these facades while it loads the ruleset:

```js
// functions/version-one.js: a Spectral custom function, unchanged
import { createRulesetFunction } from "@stoplight/spectral-core"

export default createRulesetFunction(
  { input: { type: "string" }, options: null },
  (input) => (input.startsWith("1.") ? [] : [{ message: "Version must be 1.x" }]),
)
```

The specifiers served are `@stoplight/spectral-core`, `-functions`, `-formats`, `-rulesets`, `-parsers`, `-runtime` and `@stoplight/types`; a rule module also gets `@api-spec/lint/rule` and `@api-spec/lint/compat` from the running linter. Nothing needs to be installed beside the ruleset.

## What follows Spectral

| Export | Spectral package | Notes |
|---|---|---|
| `spectralCore`, `Spectral`, `Document`, `Ruleset`, `RulesetValidationError`, `Formats`, `createRulesetFunction` | `@stoplight/spectral-core` | `createRulesetFunction` validates input and options with any JSON Schema as spectral-core configures Ajv (draft 7, allErrors, formats, ajv-errors), interpreted by `@api-spec/jv`. `Ruleset` holds a definition (aspec lint compiles it with Spectral's semantics). `Spectral` has `setRuleset`; its `run` rejects and points to `lint`/`lintDocument` ([library](library.md)) |
| `spectralFunctions` | `@stoplight/spectral-functions` 1.11.1 | the 13 core functions |
| `spectralFormats` | `@stoplight/spectral-formats` 1.9.0 | every format under its Spectral name, `extractDraftVersion`, `detectDialect` |
| `spectralRulesets` | `@stoplight/spectral-rulesets` | `oas`, `asyncapi`, `arazzo` as Spectral definitions, one object per process (a ruleset may extend, read and change them) |
| `spectralParsers`, `Json`, `Yaml` | `@stoplight/spectral-parsers` | Spectral's data and diagnostics over aspec lint's parsers |
| `spectralRuntime` | `@stoplight/spectral-runtime` 1.1.6 | `printError`, `printPath`, `printValue`, the JSON-path helpers, `readFile`, `readParsable`; `fetch` rejects (custom functions get no network) |
| `stoplightTypes` | `@stoplight/types` | `DiagnosticSeverity`, `HttpParamStyles`, `HttpOperationSecurityDeclarationTypes`, `NodeType`, `NodeFormat` |
| `spectralModules` | – | the facades by specifier (what the hook serves) |
| `installSpectralHooks(facades, options?)` | – | installs the module hook (`module.registerHooks` on Node ≥ 22.15, else `module.register`; `options.api: "register"` forces the latter). aspec lint installs it itself when a ruleset needs JavaScript |

The API report of this entry lists 24 names its signatures use but it does not export: the facade's own shapes of Spectral types that Spectral names differently (`Parser`, `ParserResult` for `IParser`, `IParserResult`; `RuleFunction`, `FunctionContext`, `FunctionOutput` for `RulesetFunction`, `RulesetFunctionContext`, `IFunctionResult`), whose names would be a promise of aspec lint's own, and the functions reached as members of the facade objects (`spectralParsers.parseYaml`, `spectralRuntime.printPath`, `spectralFormats.detectDialect`, …), which is how the module hook serves them. They are deliberately not part of aspec lint's API.

## The converter helpers

The TypeScript `aspec lint convert --emit ts` writes runs each converted Spectral rule as a tree rule ([rule](rule.md)): Spectral's core functions through `spectralKernel`, the ruleset's own functions through `hosted`, called as Spectral's runner calls them.

```ts
import { hosted, spectralKernel } from "@api-spec/lint/compat"
import { defineRule, type PathTree } from "@api-spec/lint/rule"

const versionOne = (input: string): { message: string }[] => (input.startsWith("1.") ? [] : [{ message: "Version must be 1.x" }])

const operationDescribedInfo = { name: "operation-described", message: "{{property}}: {{error}}", severity: "warn", formats: ["oas3"] } as const
const operationDescribedVisits = [
  spectralKernel("truthy", { field: "description" }, operationDescribedInfo),
  spectralKernel("defined", { field: "summary" }, operationDescribedInfo),
]
const operationDescribedPaths: PathTree = {
  "/paths": {
    "/*": {
      "/*": {
        visit: (node, ctx) => {
          for (const visit of operationDescribedVisits) visit(node, ctx)
        },
      },
    },
  },
}
export const operationDescribed = defineRule({
  id: "operation-described",
  severity: "warn",
  families: ["openapi"],
  versions: ["oas3_0", "oas3_1", "oas3_2"],
  follow: "resolved",
  paths: { openapi: operationDescribedPaths },
})

const infoVersionInfo = { name: "info-version-one", severity: "error" } as const
export const infoVersion = defineRule({
  id: "info-version-one",
  severity: "error",
  families: ["openapi"],
  follow: "resolved",
  paths: { openapi: { "/info": { "/version": { visit: hosted(versionOne, {}, infoVersionInfo) } } } },
})

export default [operationDescribed, infoVersion]
```

| Export | Contract |
|---|---|
| `spectralKernel(name, then, rule)` | a `Visitor` that calls Spectral's core function `name` (aspec lint's implementation of it) at the visited node, with the `then` item's `field` and `functionOptions`, and reports its results with the rule's message template, as Spectral's runner does |
| `hosted(fn, then, rule)` | a `Visitor` that calls a ruleset's own function `fn` the same way (`(input, options, context)`, its result checked when it returns). A function that throws or returns something other than an array of results reports a `rule-error` with its own name in Spectral's wording, at its lint target |
| `HostedFunction` | `(input: never, options: never, context: never) => unknown`: any Spectral rule function (its parameter types are its own business) |
| `SpectralThen` | one `then` item: `field` (Spectral's `field`: `@key`, a JSONPath `$…` or a lodash path below the matched value), `functionOptions` (`null` when absent, as Spectral passes them), `key` (the `given` ends in `~`: the function gets the matched member's key) |
| `SpectralRuleInfo` | the Spectral rule the function runs for (what its context's `rule` holds): `name` (required), `message` (Spectral's template: `{{error}}`, `{{property}}`, `{{path}}`, `{{value}}`, `{{description}}`), `description` (the message when the rule has none), `severity` (default `warn`), `resolved` (Spectral's `resolved`, default true), `formats` (Spectral's format names as `context.rule.formats` gives them) |
| `SpectralCoreFunction` | `alphabetical`, `casing`, `defined`, `enumeration`, `falsy`, `length`, `or`, `pattern`, `schema`, `truthy`, `typedEnum`, `undefined`, `unreferencedReusableObject`, `xor` |

`SpectralThen` and `SpectralRuleInfo` are **Extension point** (options object: new optional fields are minor). `SpectralCoreFunction` is an accepted input: a new core function name is minor.

The converter helpers stay in `/compat` (not `/rule`): they host Spectral functions, so they belong with the facades, and `@api-spec/lint/rule` stays small.
