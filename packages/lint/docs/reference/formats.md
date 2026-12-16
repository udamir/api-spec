# Output formats: `@api-spec/lint/reporters`

Turn results into output formats, the same formatters `aspec lint --format` uses. The entry is **product surface** under semver from 1.0 ([stability](stability.md)). They take `LintResult`s (a `Result` of the library entries is one: [library](library.md#results)) and re-export the result types they need, so they can be used without `@api-spec/lint`'s main entry. They run on Node.js.

```ts
import { lint, VERSION } from "@api-spec/lint"
import { formatResults } from "@api-spec/lint/reporters"

const results = await lint("openapi.yaml")
const sarif = formatResults(results, "sarif", { toolVersion: VERSION, cwd: process.cwd() })
process.stdout.write(sarif)
```

## `@api-spec/lint/reporters`

Exports `formatResults`, `FORMAT_NAMES`, `isFormatName`; types `FormatName`, `FormatOptions`, `RuleMeta` and the result types (`LintResult`, `RelatedLocation`, `Range`, `Position`, `JsonPath`, `Segment`, `SeverityNumber`, `Suggestion`).

| Export | Contract |
|---|---|
| `formatResults(results, format, options?)` | the text of the format for `results`, in the order given; every non-empty output ends with a line break |
| `FORMAT_NAMES` | every `FormatName` |
| `isFormatName(name)` | type guard for the names of `FORMAT_NAMES` |

`FormatName`: `json`, `stylish`, `junit`, `text`, `teamcity`, `github-actions`, `sarif`, `code-climate`, `gitlab`, `markdown`. An input set: a new format is minor.

## Formats

Results of every tool get the same formats. A result's `tool` has its own place in `stylish` (a column), `json` (a member) and `sarif` (a run per tool); the other formats write the rule as `tool/rule`.

| Format | Output |
|---|---|
| `stylish` | The default. A header line per source, one row per result with aligned columns (`line:column`, severity, tool when any result has one, rule, message; a multi-line message continues at the message column), a blank line between sources, then `✖ N problems (…)`. Columns align by display width. Colours only with `color`. Nothing for no results. |
| `text` | One line per result, `path:line:column severity rule message`; continuation lines of a message indented by two spaces. |
| `json` | The results as a JSON array, two-space indented, members in a fixed order (`code`, `tool`, `severity`, `message`, `source`, `path`, `range`, …); sources as the results carry them. |
| `sarif` | A SARIF 2.1.0 log: a run per tool (the native engine's run `aspec` first, when it has results or no other tool reports), `tool.driver.rules` with the rules the run's results name (described rules first, in `rules` order), `ruleId` and `ruleIndex`, levels `error`, `warning` and `note`, 1-based regions in UTF-16 code units, related locations, artifacts. Relative paths as percent-encoded URI references, absolute paths outside `cwd` as `file:` URLs. |
| `junit` | JUnit XML: `<testsuites>`, a `<testsuite>` per source, a `<testcase>` with a `<failure>` per result at or above `failSeverity`; valid XML 1.0 (characters XML does not allow are replaced by U+FFFD). |
| `github-actions` | A GitHub Actions workflow command per result: `::error`, `::warning` or `::notice` (infos and hints) with `file`, `line`, `col`, `endLine`, `endColumn` (columns only for a range within one line) and `title` (the rule); the documentation link as a second message line; values escaped as workflow commands require. |
| `markdown` | A GitHub Flavored Markdown table: severity, location, tool (when any result has one), rule (linked to its documentation), message. |
| `code-climate`, `gitlab` | A JSON array of Code Climate issues (the GitLab code quality report): `check_name`, `description`, `categories`, `severity` (`major`, `minor`, `info`), a `fingerprint` that does not change when lines move, `location.path` and `location.positions`. |
| `teamcity` | TeamCity service messages: an `inspectionType` per rule before its first result, an `inspection` per result with `SEVERITY` (`ERROR`, `WARNING`, `INFO`, `WEAK WARNING`); values escaped as service messages require. |

## Options

`FormatOptions` (**Extension point**, options object: new optional fields are minor):

| Option | Default | Meaning |
|---|---|---|
| `failSeverity` | `0` (error) | `junit` lists results of this severity or more severe |
| `cwd` | none: absolute paths stay absolute | absolute file paths below it print relative, with `/`, in every format but `json`; URLs print as they are |
| `color` | `false` | ANSI colours in `stylish` |
| `rules` | none | `RuleMeta[]` (`name`, `tool`, `description`, `documentationUrl`, `rulesetDocumentationUrl`): rule descriptions of `sarif` and `teamcity`, documentation links of `sarif`, `markdown` and `github-actions` |
| `toolVersion` | omitted | SARIF `tool.driver.version` of the native engine's run |
| `toolInformationUri` | omitted | SARIF `tool.driver.informationUri` of the native engine's run |
