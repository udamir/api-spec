# src/report

Output formats for lint results, the `@api-spec/lint/reporters` entry. The area imports only `src/core`; it uses Node built-ins (`node:util` colours, `node:path` and `node:url` paths, `node:crypto` fingerprints), `string-width` for column widths and `node-sarif-builder` for SARIF logs. The `/embed` entry does not load it.

## Exports

- `formatResults(results, format, options?)`: the text of a format, results in the order given; every non-empty output ends with a line break.
- `FORMAT_NAMES`, `isFormatName(name)`.
- Types `FormatName`, `FormatOptions`, `RuleMeta`.

## Formats

| Format | Output |
|---|---|
| `stylish` | Default. A header per source, one aligned row per result (position, severity, tool when any result has one, rule, message), a summary line. Colours with `color`. |
| `text` | One line per result: `path:line:column severity rule message`. |
| `json` | The results as a JSON array, members in a fixed order, `tool` included. |
| `sarif` | SARIF 2.1.0: a run per tool, `tool.driver.rules`, `ruleIndex`, 1-based regions, related locations, artifacts. |
| `junit` | JUnit XML: a test suite per source, a failing test case per result at or above `failSeverity`. |
| `github-actions` | GitHub Actions workflow commands (`::error file=…,line=…::message`). |
| `markdown` | A GitHub Flavored Markdown table. |
| `code-climate`, `gitlab` | Code Climate issues, the GitLab code quality report. |
| `teamcity` | TeamCity `inspectionType` and `inspection` service messages. |

A result of an external tool shows its rule as `tool/rule` where the format has no place of its own for the tool.

## Options

| Option | Default | Meaning |
|---|---|---|
| `cwd` | none | Absolute file paths below it print relative, with `/` (every format but `json`). URLs print as they are. |
| `color` | `false` | ANSI colours in `stylish`. |
| `failSeverity` | `0` | `junit` lists results of this severity or more severe. |
| `rules` | none | `RuleMeta[]`: rule descriptions (SARIF, TeamCity) and documentation links (SARIF, `markdown`, `github-actions`). |
| `toolVersion`, `toolInformationUri` | none | SARIF driver of the native engine's run. |
