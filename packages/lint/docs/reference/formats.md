# Output formats: `@api-spec/lint/reporters` and `@api-spec/lint/reporters/redocly`

Turn results into the output formats of Spectral and of Redocly CLI, the same formatters `aspec lint --format` uses. Both entries are **product surface** under semver from 1.0 ([stability](stability.md)). They take `LintResult`s (a `Result` of the library entries is one: [library](library.md#results)) and re-export the result types they need, so they can be used without `@api-spec/lint`'s main entry; they run anywhere (no Node APIs).

```ts
import { lint, VERSION } from "@api-spec/lint"
import { formatResults } from "@api-spec/lint/reporters"
import { formatRedocly, redoclyTotals } from "@api-spec/lint/reporters/redocly"
import { readFileSync } from "node:fs"

const results = await lint("openapi.yaml")
const sarif = formatResults(results, "sarif", { toolVersion: VERSION, cwd: process.cwd() })
const { output, hidden } = formatRedocly(results, "codeframe", {
  readSource: (source) => readFileSync(source, "utf8"),
  totals: redoclyTotals(results),
})
process.stdout.write(`${sarif}\n${output}`)
if (hidden !== "") process.stderr.write(hidden)
```

## `@api-spec/lint/reporters`: Spectral's formats

Exports `formatResults`, `FORMAT_NAMES`, `isFormatName`; types `FormatName`, `FormatOptions`, `RuleMeta` and the result types (`LintResult`, `RelatedLocation`, `Range`, `Position`, `JsonPath`, `Segment`, `SeverityNumber`, `Suggestion`).

| Export | Contract |
|---|---|
| `formatResults(results, format, options?)` | the text Spectral 6.17.1's formatter of the same name writes for `results`, in the order given (the formats do not sort, except `markdown` by line within a source); no trailing newline unless Spectral writes one |
| `FORMAT_NAMES` | every `FormatName`, in Spectral CLI's order |
| `isFormatName(name)` | type guard for the names of `FORMAT_NAMES` |

`FormatName`: `json`, `stylish`, `junit`, `html`, `text`, `teamcity`, `pretty`, `github-actions`, `sarif`, `code-climate`, `gitlab`, `markdown`. An input set: a new format is minor.

`FormatOptions` (**Extension point**, options object: new optional fields are minor):

| Option | Default | Meaning |
|---|---|---|
| `failSeverity` | `0` (error) | `junit` lists results of this severity or more severe (Spectral's `--fail-severity`) |
| `cwd` | none: absolute sources stay absolute | base directory of the relative paths `github-actions`, `sarif`, `code-climate` and `gitlab` print |
| `color` | `false` | ANSI colours in `stylish` and `pretty` |
| `width` | the layout Spectral prints when stdout is not a terminal | terminal width for `pretty` |
| `rules` | none | `RuleMeta[]` in ruleset order (`name`, `description`, `documentationUrl`, `rulesetDocumentationUrl`): SARIF `rules`, the documentation links of `markdown` and `github-actions` |
| `toolVersion` | omitted | SARIF `tool.driver.version` |
| `toolInformationUri` | omitted | SARIF `tool.driver.informationUri` |
| `spectralCompat` | `false` | byte parity with Spectral's formatters (`@stoplight/spectral-formatters` 1.6.0), quirks included: unescaped sources in `junit` and `teamcity`, Spectral's names, partial workflow-command escaping, the `stylish` digit rewrite, `markdown`'s padding. Default: correct output (valid XML in `junit`, escaped `teamcity` and `github-actions` data) |

## `@api-spec/lint/reporters/redocly`: Redocly CLI's formats

Exports `formatRedocly`, `REDOCLY_FORMAT_NAMES`, `isRedoclyFormatName`, `redoclyTotals`; types `RedoclyFormatName`, `RedoclyFormatOptions`, `RedoclyOutput`, `RedoclyPositions`, `RedoclyTotals` and the result types. The command line's progress lines (`validating …`, the summary line) are internal.

| Export | Contract |
|---|---|
| `formatRedocly(results, format, options?)` | `RedoclyOutput`: `output` (Redocly's stdout) and `hidden` (its "more problems hidden" line, stderr) for the results of one API (or, for `checkstyle` and `junit`, of every API of a run), as Redocly's `formatProblems` writes them: sorted by severity (stable, the given order within a severity), cut at `maxProblems`; nothing but `json` and `junit` for a run without problems |
| `REDOCLY_FORMAT_NAMES` | every `RedoclyFormatName`, in Redocly's `--format` order |
| `isRedoclyFormatName(name)` | type guard |
| `redoclyTotals(results, ignored?)` | `RedoclyTotals`: `errors`, `warnings` (every other problem: Redocly has no info or hint severity), `ignored` (problems an ignore file suppressed; default 0) |

`RedoclyFormatName`: `codeframe`, `stylish`, `json`, `checkstyle`, `codeclimate`, `summary`, `markdown`, `github-actions`, `junit`. An input set: a new format is minor.

`RedoclyFormatOptions` (**Extension point**, options object: new optional fields are minor):

| Option | Default | Meaning |
|---|---|---|
| `cwd` | none: absolute sources stay absolute | base directory of the relative paths (Redocly: `process.cwd()`) |
| `color` | `false` | colours (`codeframe`, `stylish`, `summary`) |
| `maxProblems` | `100` | problems shown after the sort (`--max-problems`) |
| `totals` | the results' totals, nothing ignored | the totals `json` and `markdown` print |
| `version` | `"2.0"` | `json`'s `version` |
| `readSource` | none | the text of a source, for `codeframe` (and the end column of a range that ends at a line start) |
| `locate` | the positions of each result's range | `(source, path, onKey) => RedoclyPositions \| undefined`: Redocly's positions of a path (1-based lines and columns, the end after the last character) |
