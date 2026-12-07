# `@api-spec/lint/convert`: the converter as a library

`aspec lint convert` from JavaScript: turn the custom rules of a Spectral, Redocly, vacuum or ESLint (graphql-eslint) configuration into native rules of `aspec-lint.yaml` (declarative rules, or tree rules of a TypeScript module), and verify that the converted configuration gives the same results. **Product surface** under semver from 1.0 ([stability](stability.md)). What converts to what, the fidelity levels and the report are described in the guide [`aspec lint convert`](../migration/convert.md); this page is the API.

Exports `convert`, `verify`; types `ConvertOptions`, `VerifyOptions`, `ConvertResult`, `ConvertRun`, `ConvertDialect`, `RuleConversion`, `Fidelity`, `Route`, `MutationTarget`, `Verification`, `VerificationCorpus`, `RuleVerification`, `Difference`, `Side`, and the library types their signatures use: `Result`, `LintResult`, `RelatedLocation`, `Range`, `Position`, `JsonPath`, `Segment`, `SeverityNumber`, `Suggestion`, `RulesetInput`, `LoadedRuleset` (27 symbols; the same declarations as [the library's](library.md)).

```ts
import { convert, verify } from "@api-spec/lint/convert"

// convert .spectral.yaml, emit TypeScript tree rules, verify on the repository's documents
const run = await convert({ file: ".spectral.yaml", emit: "ts", documents: ["specs/api.yaml"] })
for (const rule of run.rules) console.log(rule.rule, rule.route, rule.fidelity, rule.output)
if (run.verification !== undefined && run.verification.differences.length > 0) process.exitCode = 1
// run.text is aspec-lint.yaml, run.module?.text the TypeScript module: the caller writes them

// compare any two configurations on documents and their mutations
const verification = await verify({ ruleset: ".spectral.yaml" }, { ruleset: "aspec-lint.yaml" }, { documents: ["specs/api.yaml"] })
console.log(verification.original, verification.converted, verification.differences.length)
```

## `convert(options?)`

```ts
const convert: (options?: ConvertOptions & Partial<VerifyOptions>) => Promise<ConvertRun>
```

Converts the configuration and verifies the conversion: on `documents` when given, else on the documents the configuration names in `apis` (Redocly's `root`, aspec lint's `entry`), else on the built-in sample corpus (`verification.corpus` says which). An ESLint configuration is converted without verification. Nothing is written: `ConvertResult.text` (and `module.text`) are the files `aspec lint convert --write` would write.

`ConvertOptions` (**Extension point**, options object: new optional fields are minor):

| Option | Default | Meaning |
|---|---|---|
| `file` | the vendor configuration found in `cwd` | the configuration file to convert, relative to `cwd` |
| `files` | none | several vendor files merged (as `migrate` takes them), instead of `file` |
| `from` | `"auto"` | the dialect of `file`: `auto` (by its name and content), `spectral`, `redocly`, `vacuum`, `eslint` |
| `native` | `false` | set the catalog rules a native implementation covers by their canonical ids (`migrate --native`) instead of keeping them with the import |
| `emit` | `"yaml"` | converted Spectral rules as declarative rules of `aspec-lint.yaml` (`yaml`), or as tree rules of a TypeScript module, `aspec-lint.rules.ts` (`ts`), that `aspec-lint.yaml` names; a rule TypeScript cannot express is still written as YAML when it can be |
| `acceptApproximate` | `false` | also write approximate conversions (each must verify identical, else it stays on the fallback route) |
| `cwd` | `process.cwd()` | where the configuration is found and `aspec-lint.yaml` goes |

plus the `VerifyOptions` below (all optional here).

`ConvertRun` is a `ConvertResult` with `verification?: Verification`.

`ConvertResult`:

| Member | Meaning |
|---|---|
| `file`, `text` | `aspec-lint.yaml` in `cwd`, and its text |
| `module` | `{ file, text }`: the TypeScript module of the converted rules (`emit: "ts"`), absent without one |
| `sources` | the vendor files it imports (what the fallback and catalog rules keep), each `{ file, dialect }` |
| `rules` | `RuleConversion[]`: per rule its name (`rule`, the result code), `source` (`file` or `file rule/x`), `route`, `fidelity`, `reason`, `output` (where the converted rule is, or what keeps the original: `import: .spectral.yaml`) and `verified` |
| `definitions` | the definitions written, by rule name (declarative rules, and `{ module }` for the module's rules) |
| `targets` | `MutationTarget[]`: where the converted path rules check (`code`, `patterns`, `fields`); the verifier's mutations go there |
| `notes` | notes for the user |

`Route`: `tree` (a native rule), `catalog` (a built-in catalog rule by its canonical id), `fallback` (kept with the vendor import). `Fidelity`: `exact`, `exact with options`, `approximate`, `not convertible`. `ConvertDialect`: `spectral`, `redocly`, `vacuum`, `eslint`, `native` (`aspec-lint.yaml`), `buf`. These three are closed sets in 1.0 ([closed sets](stability.md#closed-sets)).

## `verify(original, converted, options)`

```ts
const verify: (
  original: Side,
  converted: Side,
  options: VerifyOptions & { readonly targets?: readonly MutationTarget[]; readonly codes?: readonly string[] },
) => Promise<Verification>
```

Lints the documents (and generated mutations of them) with both configurations and compares the results. A `Side` is `{ ruleset: RulesetInput, ignoreFiles? }` ([library](library.md#rulesets-are-opaque)). `targets` direct the mutations (a conversion's `targets`); `codes` name the result codes to tally even when no document has a result for them.

`VerifyOptions` (**Extension point**, options object: new optional fields are minor):

| Option | Default | Meaning |
|---|---|---|
| `documents` | required for `verify` | the documents to lint (files, relative to `cwd`) |
| `cwd` | `process.cwd()` | the working directory |
| `mutations` | `true` | generate mutations of the documents that make the converted rules fire |
| `ignoreFiles` | none | ignore files the original configuration runs with (vacuum's `--ignore-file`) |

`Verification`: `documents`, `mutations`, `original` and `converted` (result counts), `differences` (`Difference[]`: `side` `original` or `converted`, the `result` only that side has, the `mutation` it was found on), `rules` (a `Map` from result code to `RuleVerification`: `documents`, `mutations` generated for the rule, `results` of the original configuration, `fired` (mutations on which the original configuration gave more results of the rule than on the document), `differences`), `corpus` (`documents`, `apis` or `samples`, when the documents were not given).

## The TypeScript output

With `emit: "ts"` the module imports `defineRule` and `PathTree` from [`@api-spec/lint/rule`](rule.md) and the converter helpers `hosted` and `spectralKernel` from [`@api-spec/lint/compat`](compat.md#the-converter-helpers); both are frozen, so a converted module written by 1.x keeps compiling and running on every later 1.x.
