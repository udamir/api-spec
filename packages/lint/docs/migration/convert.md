# `aspec lint convert`: custom rules as native rules

`aspec lint migrate` moves the rules aspec lint implements natively into `aspec-lint.yaml` and leaves your **custom rules** with the imported vendor file. `aspec lint convert` turns those custom rules into native rules: each Spectral rule (from a `.spectral.*` file or a vacuum ruleset) and each Redocly configurable rule becomes a rule of `aspec-lint.yaml` where the conversion keeps its results, and the conversion is **verified**: the documents you give (and generated mutations of them) are linted with the original configuration and with the converted one, and any difference fails the command.

```text
aspec lint convert [configuration] [documents..] [--from auto|spectral|redocly|vacuum|eslint] [-r <file>]
                   [--accept approximate] [--ignore-file <file>]... [--no-mutations] [--strict]
                   [--write [--force]] [--json]
```

```sh
aspec lint convert .spectral.yaml specs/**/*.yaml            # convert and verify on the repository's specs
aspec lint convert redocly.yaml --json > convert.json          # CI: the report as JSON, exit 1 on a difference
aspec lint convert .spectral.yaml --accept approximate --write specs/*.yaml
aspec lint migrate --native --write specs/**/*.yaml            # migrate; custom rules through convert
```

| Option | Meaning |
|---|---|
| `configuration` | the file to convert: a Spectral ruleset (YAML, JSON, JavaScript, TypeScript), `redocly.yaml`, a vacuum ruleset, an ESLint configuration with graphql-eslint, or an `aspec-lint.yaml` / `buf.yaml` (reported as they are). Default: the `.spectral.*` file and `redocly.yaml` of the working directory. With `-r <file>` every positional is a document. |
| `documents` | documents to verify with (files or globs, as `lint` takes them). Without documents the conversion is verified on the documents the configuration names in `apis` (Redocly's `root`, aspec lint's `entry`), else on the built-in sample corpus (small OpenAPI 2.0/3.0/3.1, AsyncAPI 2.6/3.0 and Arazzo documents); the report says which. |
| `--from` | the dialect of the file when its name does not tell it (a vacuum ruleset is told by its content) |
| `--accept approximate` | also write conversions whose equivalence is not proven by construction; each must verify identical on the documents, else it stays with the import |
| `--ignore-file` | ignore files the original configuration runs with (vacuum's `--ignore-file`) |
| `--no-mutations` | verify on the documents only |
| `--strict` | fail when a converted rule reports nothing on the documents and their mutations (it was not exercised) |
| `--write` | write `aspec-lint.yaml` in the working directory instead of printing it; `--force` replaces an existing one |
| `--json` | print the conversion as JSON: the configuration text, every rule's conversion and the verification |

Exit status: **0** identical (or not verified), **1** a difference that remains (or `--strict` with a rule that was not exercised), **2** a usage or configuration error (the original configuration is invalid: it is rejected as its tool rejects it).

## What it writes

```yaml
# aspec lint configuration converted from .spectral.yaml by `aspec lint convert`.
import: [.spectral.yaml]
rules:
  operation-ids-camel:
    severity: warn
    dialect: spectral
    formats: [oas3]
    follow: resolved
    then: { field: operationId, casing: camel }
    paths: { openapi: { "/paths/*/{get,put,post,delete}": {} } }
```

The file still imports the vendor file: the catalog rules it sets (`extends: spectral:oas`, Redocly's built-ins, vacuum's presets) keep running from there with the vendor's messages, and so do the rules that are not converted. A converted rule keeps its name, so it replaces the imported rule of that name and its results keep their code. The converted rules are [declarative rules](../rules/format/README.md): Spectral rules in the Spectral dialect (`dialect: spectral`: Spectral's field resolution and absent values), Redocly configurable rules in the Redocly dialect (`dialect: redocly`: the same definition, compiled by the same dialect).

## What converts to what

| Source | Converts to | Fidelity |
|---|---|---|
| Spectral rule whose every `given` is in the certified subset (members, wildcards, unions, `..` deep steps the runner's traversal zones cannot cut, a last filter, a trailing `~`) and whose `then` functions are core functions with a declarative assertion (`truthy`, `falsy`, `defined`, `undefined`, `pattern`, `casing`, `enumeration`, `length`, `schema` without `dialect`/`allErrors`, `xor`, `or`) | a path rule: each `given` a compact pattern (`$.paths[*]['get','put']` → `/paths/*/{get,put}`, `$..x` → `/**/x`, member names escaped: `$.paths['/pets/{id}']` → `/paths/~1pets~1{id}`), `resolved` → `follow`, each `then` a check; a key match (`$.paths[*]~`) checks the key (`key: true`); a filter becomes the position's `when` (conjunctions of `@.a.b`, `!@.a.b`, `@.a.b === literal`, `@.a.b !== literal` as a JSON Schema of the node; `@property === 'name'` names the position) | exact; approximate when the rule has no `formats` (Spectral runs it on documents of any format, path rules on API documents only) |
| … with another filter (`==`, `<`, `||`, parentheses, members JavaScript reads from prototypes such as `@.length`), a key match with a `field`, an uncertified expression (`^`, `@parent`, slices, jsonpath-plus syntax, a deep step the zones cut), a scoped alias, or another function (`alphabetical`, `unreferencedReusableObject`, the rulesets' functions, custom functions) | stays a Spectral rule, with the import | not convertible (the reason names the feature) |
| vacuum custom rule | as a Spectral rule | approximate at best (vacuum resolves fields and words messages its own way) |
| Redocly configurable rule (`rule/…`) | a `dialect: redocly` rule with the spec versions it is configured for | exact; not convertible when it calls plugin assertion functions or versions configure it differently |
| Spectral, Redocly and vacuum built-ins | the catalog rules the import sets, unchanged (with `migrate --native`: set by aspec lint id) | exact (approximate with `--native`: aspec lint's messages and codes) |
| graphql-eslint settings of an ESLint configuration | catalog ids with graphql-eslint's options and presets (what `migrate` writes) | exact with options; settings aspec lint cannot run are dropped and reported (ESLint rules have no fallback route; not verified: aspec lint does not run ESLint) |
| `aspec-lint.yaml`, `buf.yaml` | unchanged | exact |
| a rule set per document or API (Spectral `overrides`, Redocly `apis`) or disabled | stays with the import | not convertible |

TypeScript output (`defineRule` modules with Spectral's functions hosted) is not written yet: rules that need it stay with the import, so the converted configuration's results stay the same.

## The report

One row per rule, then the counts per fidelity level and the verification:

```text
rule        source          route     fidelity         output                  verified
own-title   .spectral.yaml  tree      exact            aspec-lint.yaml         1 docs, 2 results, 2/3 mutations fired =
own-keys    .spectral.yaml  fallback  not convertible  import: .spectral.yaml  –  a key match (~) with a field has no declarative form
info-contact .spectral.yaml catalog   exact            import: .spectral.yaml  –

exact: 2, not convertible: 1
Verified on 1 documents and 3 mutations: 131 results with the original configuration, 131 with the converted one, 0 differences
```

| Fidelity | Meaning | Written |
|---|---|---|
| exact | the same results by construction (a certified expression, the same check, the same messages) | yes; verified |
| exact with options | a catalog implementation with options that reproduce the vendor's behaviour | yes; verified where aspec lint runs the vendor's tool |
| approximate | equivalence not proven by construction | with `--accept approximate`; verified |
| not convertible | stays with the import on the fallback route | no |

## Verification

The verifier lints each document with the original configuration (as `aspec lint` runs it without `aspec-lint.yaml`) and with the converted one, in one process, and compares the results as multisets of (file, code, severity, path, message, range, related locations, `from`). Besides the documents it lints **mutations**: at the first two places each converted rule's patterns match, the checked member is removed, emptied and replaced by an odd value, so a rule that reports nothing on your documents is still compared where it fires. The report gives per rule the documents, the results of the original configuration and the mutations that made it report more. A converted rule that differs goes back to the import (reported as not convertible, with "the verification found differences") and the configuration is verified again; when differences remain that no converted rule explains (merged with native rules, the imported vendor file runs some of its own rules differently), every converted rule goes back and the import alone remains, which keeps the vendor's results. A difference left after that fails the command. `aspec lint migrate`'s comparison (`migrate … <documents>`) is the same verifier, on the documents only. Given no documents, `convert` verifies on the documents of the configuration's `apis`, else on its built-in samples (written to a temporary directory and removed afterwards): a check of the conversion itself, not of your documents, so give your documents for the verdict that matters.

## On aspec lint's suites

`scripts/convert-gate.ts` runs the converter on every vendor configuration of aspec lint's parity suites, verified on the suites' documents and mutations. Every configuration verifies identical or is rejected as its tool rejects it:

| Suite | Configurations | Rules: exact / approximate / not convertible / catalog |
|---|---|---|
| OpenLint conformance rulesets | 202 verified identical, 52 rejected alike | 21 converted exact, 159 approximate (no formats), 66 not convertible, 5 catalog; with `--accept approximate` 75 approximate rules verify and are written |
| Redocly CLI `redocly lint` e2e configurations | 175 identical, 4 rejected alike | 110 configurable rules in the Redocly dialect, 10 kept (plugin assertions, per-API settings), 1,823 catalog |
| Redocly rule unit configurations | 687 identical | 1,236 catalog |
| vacuum presets and a custom vacuum ruleset | 7 identical | 302 catalog, 2 approximate |
| graphql-eslint rule settings and presets | 129 converted (not verified) | 129 exact with options |
| third-party rulesets (OWASP, APIs You Won't Hate, Baloise ×2, IBM; Azure's three) | 5 identical on their suites' documents; Azure's 3 rejected alike (Spectral rejects their extra rule members without the suites' preprocessing) | 6 converted, 43 approximate kept (no formats; key matches and filters among them now convert), 164 not convertible (70 custom functions, 41 uncertified givens, 4 filters with loose equality or method calls, 12 OWASP rules that the verification found different once merged with native rules), 39 catalog; with `--accept approximate` 47 rules are written and verify identical (29 before key matches and filters converted) |
| totals | 1,200 configurations verified identical, 59 rejected alike, 129 ESLint configurations converted | — |
