# `@api-spec/lint/convert`: the converter as a library

`aspec lint convert` from JavaScript: turn the lint configurations of other tools (Spectral rulesets, `redocly.yaml`, ESLint configurations with graphql-eslint, `buf.yaml`) into one `aspec-lint.yaml` over the native rule catalog and native declarative rules, with a report entry per rule, and compare the converted configuration with the original on documents. **Product surface** under semver from 1.0 ([stability](stability.md)). What converts to what and how to read the report is described in the guide [`aspec lint convert`](../migration/convert.md); this page is the API.

Exports `convert`, `verify`, `checkMapping`; types `ConvertOptions`, `ConvertIO`, `KeepMode`, `ConvertResult`, `ConvertedInput`, `NativeConfig`, `NativeSetting`, `NativeRule`, `NativeOverride`, `NativeApi`, `ExtendsEntry`, `ImportEntry`, `ConversionEntry`, `ConversionTotals`, `Outcome`, `Reason`, `Tool`, `VerifyOptions`, `Verification`, `RuleVerification`, `VerifiedResult` (24 symbols).

```ts
import { convert, verify } from "@api-spec/lint/convert"

// convert .spectral.yaml; the rules that do not convert keep running through Spectral
const result = await convert({ files: [".spectral.yaml"], keep: "import" })
for (const entry of result.entries) console.log(entry.id, entry.outcome, entry.target?.join(", ") ?? entry.reason)
if (result.totals.unconvertible > 0) process.exitCode = 1
// result.text is the aspec-lint.yaml: the caller writes it

// lint documents with the original configuration (through its tool) and with the converted one
const verification = await verify(result, { documents: ["specs/api.yaml"] })
for (const rule of verification.rules) console.log(rule.id, rule.both, rule.onlyVendor.length, rule.onlyNative.length)
```

## `convert(options?)`

```ts
const convert: (options?: ConvertOptions) => Promise<ConvertResult>
```

Reads the configuration files (`files`, else the ones found in `cwd`) and converts them into one `aspec-lint.yaml`, in the order given (a later file's explicit setting wins). Nothing is written and no tool runs: `ConvertResult.text` is the file `aspec lint convert --write` writes. A file that cannot be read rejects with `ruleset-not-found`, one that cannot be parsed with `ruleset-invalid`; no file found rejects with `ruleset-not-found`.

`ConvertOptions` (**Extension point**, options object: new optional fields are minor):

| Option | Default | Meaning |
|---|---|---|
| `files` | the configuration files found in `cwd` | the files to convert, relative to `cwd`. The format comes from the name (`.spectral.*`, `redocly.yaml`, `eslint.config.*`, `.eslintrc*`, `buf.yaml`), else from the members; any other file is read as a Spectral ruleset. A JavaScript or TypeScript Spectral ruleset is loaded through Spectral's bundler (its packages must be installed) and its data converted; its custom functions stay opaque and their rules are `custom-function` |
| `cwd` | `process.cwd()` | the directory of relative paths and of discovery |
| `keep` | `"drop"` | `KeepMode`: what happens to the rules that do not convert. `drop`: they are reported only. `import`: they still run through their tool: a Spectral ruleset is extended with its rules off and those rules on (`extends` of vacuum's built-in sets are dropped and reported `out-of-scope`), a `redocly.yaml` or `buf.yaml` is imported with the rules that converted turned off (`rules: { <code>: off }`), so no result is reported twice (their entries become `imported`); ESLint configurations cannot be kept this way |
| `from` | the tool each file's name (or its members) tells | `Tool`: the tool whose configurations the files are (`spectral`, `redocly`, `graphql-eslint`, `buf`): the files given are read as its configurations, discovery finds only its files |
| `ignoreFiles` | none | ignore files written into the configuration's `ignoreFiles`, relative to `cwd` |
| `io` | Node's file system | `ConvertIO` (`readFile`, `resolvePackage`, `listDirectory`): file access of the conversion |

Discovery uses the file names `aspec lint` discovers: in `cwd`, one Spectral ruleset (`.spectral.yaml`, `.yml`, `.json`, `.js`, `.mjs`, `.cjs`, `.ts`, `.mts`, `.cts`, the leading dot optional), `redocly.yaml`, one ESLint configuration (`eslint.config.*`, else `.eslintrc*`) and `buf.yaml`, in that order (of several names of one kind, the first in code-point order), and converts every one found.

`ConvertResult`:

| Member | Meaning |
|---|---|
| `cwd` | the directory the files are relative to |
| `inputs` | `ConvertedInput[]`: each converted file (`file`, relative to `cwd`) and its `tool` |
| `config` | `NativeConfig`: the `aspec-lint.yaml` as data (`extends`, `import`, `rules`, `overrides`, `apis`, `ignoreFiles`) |
| `text` | the `aspec-lint.yaml` as YAML, with a header comment naming the converted files; deterministic |
| `entries` | `ConversionEntry[]`: one per rule, preset and `extends` entry read, in reading order |
| `totals` | `ConversionTotals`: the number of entries per outcome, and in all (`rules`) |

`ConversionEntry`: `file` (relative to `cwd`), `tool`, `id` (the tool's rule id, preset or `extends` entry), `outcome`, `target` (the native rule ids, preset or declarative rule it became), `reason` (why it did not convert exactly), `note` (what differs, in one sentence).

`Outcome`: `catalog` (a setting of a native catalog rule or preset), `declarative` (a native declarative rule), `approximate` (a catalog rule or declarative rule with the same intent and a different reach or message; the note says how), `imported` (runs through its tool, `keep: "import"`), `unconvertible`. `Reason`: `custom-function`, `unknown-rule`, `no-native-equivalent`, `unsupported-path`, `unsupported-option`, `unsupported-message`, `remote-extends`, `out-of-scope`. `Tool`: `spectral`, `redocly`, `graphql-eslint`, `buf`. These are closed sets in 1.0 ([closed sets](stability.md#closed-sets)).

## `verify(result, options)`

```ts
const verify: (result: ConvertResult, options: VerifyOptions) => Promise<Verification>
```

Lints the documents with the original configuration files (each through its tool) and with the converted `aspec-lint.yaml` (native rules), and compares the results per converted rule by file and JSON pointer. It runs the tools, so their packages must be installed: a missing one rejects with `vendor-missing`. ESLint configurations are not verified (they are listed in `skipped`).

`VerifyOptions` (**Extension point**, options object: new optional fields are minor): `documents` (required, relative to `cwd`), `cwd` (default: the conversion's), `io` (`{ readFile }`).

`Verification`: `documents` (how many were linted), `rules` (`RuleVerification[]`: per converted rule its `tool`, `id`, `target`, `both` (places both configurations reported), `onlyVendor` and `onlyNative` (the results only one side reported, each a `VerifiedResult`: `code`, `file`, `pointer`, `message`)), `unmatched` (native results of rules no converted rule became: preset deltas and defaults), `duplicated` (results a kept tool reported for a rule that converted: reported twice, empty for a conversion with `keep: "import"`), `skipped` (converted files whose tool the verification cannot run from the file alone).

## `toolOfDialect(dialect)`

```ts
const toolOfDialect: (dialect: string) => Tool | undefined
```

The tool that reads a configuration dialect: a tool's name gives that tool, `vacuum` gives `spectral` (a vacuum ruleset is read as a Spectral ruleset), any other name `undefined`. Use it to turn a dialect name into `ConvertOptions.from`.

## `checkMapping(options?)`

```ts
const checkMapping: (options?: ConvertOptions) => Promise<string[]>
```

The problems of the converter's mapping tables, as sorted lines: entries of the wrong shape, and native rule ids or options they name that the native catalog does not have. Empty when the tables are consistent with the installed catalog.
