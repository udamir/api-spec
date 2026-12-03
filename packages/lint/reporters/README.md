# @fast-lint/reporters

Output formats for lint results. The formats have Spectral CLI's names and write the same bytes as `@stoplight/spectral-formatters` 1.6.0 (the version Spectral CLI 6.17.1 uses), except for the deviations listed below. The package has no runtime dependency besides `@fast-lint/core` and no Node API: it runs in browsers (the `pretty` width measurement needs the RegExp `v` flag: Node 20+, current browsers; that expression is compiled on first use, as it takes about 7 ms).

## Exports

| Export | Semantics |
|---|---|
| `formatResults(results: readonly LintResult[], format: FormatName, options?: FormatOptions): string` | Formats the results in the order given (no format sorts, except `markdown` by start line within a source). The returned text ends with a newline only where Spectral writes one (`stylish`, `pretty`, `junit`, `html`). |
| `FORMAT_NAMES: readonly FormatName[]` | `json`, `stylish`, `junit`, `html`, `text`, `teamcity`, `pretty`, `github-actions`, `sarif`, `code-climate`, `gitlab`, `markdown` (Spectral CLI's order). |
| `isFormatName(name: string): name is FormatName` | True for the names above (own names only). |
| `type FormatName` | The union of the names above. `gitlab` is an alias of `code-climate` (GitLab Code Quality). |
| `type FormatOptions` | See below; every member is optional. |
| `type RuleMeta` | `{ name, description?, documentationUrl?, rulesetDocumentationUrl? }`: one rule of the ruleset, as Spectral's formatters read it from the `Ruleset`. |

### Options

| Option | Used by | Semantics |
|---|---|---|
| `failSeverity?: Severity` | `junit` | Lists the results of this severity or more severe (Spectral's `--fail-severity`). Default `0` (error), Spectral CLI's default. |
| `cwd?: string` | `github-actions`, `sarif`, `code-climate`, `gitlab` | Base of the relative paths these formats print (Spectral uses `process.cwd()`, which the package never reads). Absent: absolute sources stay absolute; relative sources and URLs are printed as Spectral prints them. |
| `color?: boolean` | `stylish`, `pretty` | ANSI colours, as chalk 4 writes them at colour level 1 or more. Default `false`. |
| `width?: number` | `pretty` | Terminal width (Spectral reads `process.stdout.columns`). Absent: the layout Spectral prints when stdout is not a terminal. |
| `rules?: readonly RuleMeta[]` | `sarif`, `markdown`, `github-actions` | The ruleset's rules in ruleset order: SARIF `tool.driver.rules` (`shortDescription`, `helpUri`) and `ruleIndex`; documentation links of `markdown` and `github-actions` (the rule's `documentationUrl`, else `<rulesetDocumentationUrl>#<name>`). |
| `toolVersion?: string` | `sarif` | `tool.driver.version`; omitted when absent. |
| `toolInformationUri?: string` | `sarif` | `tool.driver.informationUri`; omitted when absent. |

## Formats

| Format | Content |
|---|---|
| `stylish` | Spectral's default: a table per source (range, severity, code, message, dotted path, documentation URL) and a summary line; empty when no result has a source. |
| `pretty` | cliui columns per source, the number of distinct codes and the summary. |
| `json` | The results as a tab-indented JSON array (`code`, `path`, `message`, `severity`, `range`, `source`, `documentationUrl` when set). |
| `text` | `source:line:column severity code "message" [url]` per result. |
| `teamcity` | `##teamcity[inspectionType …]` and `##teamcity[inspection …]` service messages. |
| `junit` | A `testsuite` per source, a failing `testcase` per result of `failSeverity` or more severe. |
| `html` | Spectral's report page with a foldable table per source. |
| `markdown` | A table of code (linked to the rule documentation), path, message, severity, start, end, source. |
| `github-actions` | `::error file=…,line=…::message` workflow commands. |
| `sarif` | SARIF 2.1.0: one run with the rules, results with 1-based regions, one artifact per file with its language. |
| `code-climate`, `gitlab` | GitLab Code Quality issues; the fingerprint is `<path>:<dotted JSON path>:<code>` (Spectral 6.17.1 does not hash it). |

`stylish`, `pretty`, `text`, `teamcity`, `junit`, `html` and `markdown` only show results with a `source` (Spectral groups by source); `json`, `sarif`, `github-actions` and `code-climate` show every result, with the path `.` for a result without a source.

## Spectral parity

Verified byte for byte against `@stoplight/spectral-formatters` 1.6.0 (colour off and on, several terminal widths, with and without rules, every `failSeverity`):

- hand-written result sets (`src/differential.test.ts`, cases in `test/cases.ts`): no results, every severity, sources of every kind (absolute, relative, `..`, URLs, `file:` URLs, Windows drives, numeric names, no extension, empty), no source, characters that need escaping in XML, HTML, Markdown, TeamCity and workflow commands, control characters, lone surrogates, ANSI sequences in messages, CJK, emoji, combining marks, long and multi-line messages, unusual JSON paths, documentation URLs;
- results that Spectral 6.17.1 produces with `spectral:oas` and `spectral:asyncapi` on corpus documents (`test/spectral-results.corpus.test.ts`: a sample of 8 documents by default, all 79 documents and 8648 results with `FAST_LINT_FULL=1`);
- the ported helpers against their originals: `@stoplight/path` `relative` and `extname`, Node's `path.posix.extname`, `printPath(EscapedPointer)`, chalk 4, strip-ansi 6, string-width 4 (every code point), wrap-ansi 7, cliui 7 and text-table 0.2.

Spectral behaviour kept for byte parity, although it is questionable: `junit` and `teamcity` write the source (and `junit` the rule code) unescaped, so a path with `&` or `"` gives invalid XML; `junit` splits only the first `]]>` of a message in CDATA; `junit` and `html` keep Spectral's names (`org.spectral`, "Spectral Report"); `github-actions` escapes only line breaks in messages (not `%`, `\r`, or `,` and `:` in properties); `stylish` rewrites the first `<digits><white space><digits>` of each table line as `<digits>:<digits>`; `markdown` pads a cell to the width of the first column of its row that has the same text; SARIF `sourceLanguage` comes from node-sarif-builder's extension table (`https://example.com` is "DIGITAL Command Language"; an extension named like an `Object.prototype` member gives `{}` or no language).

## Deviations from Spectral

| Where | Spectral 6.17.1 | fast-lint | Why |
|---|---|---|---|
| `sarif` tool | `spectral`, Spectral's version, `https://github.com/stoplightio/spectral` | `fast-lint`, `toolVersion`, `toolInformationUri` (each omitted when absent) | tool identity |
| `html` | ` - Generated on <Date.toString()>` after the summary | left out | determinism (design 01 N6) |
| `pretty` | width from `process.stdout.columns` | `width` option | determinism; absent gives Spectral's non-terminal layout |
| `github-actions`, `sarif`, `code-climate` | paths relative to `process.cwd()` | relative to `cwd`; absolute without it | determinism, no Node API |
| `stylish`, `pretty` | colours when chalk detects colour support | colours only with `color: true` | determinism |
| a source named `__proto__` | throws a `TypeError` in every format that groups by source | grouped like any other source | robustness |
| `sarif` | throws on a rule with an empty description, on text containing `SARIF_BUILDER_INVALID`, on a negative position, and without a ruleset | writes `No description.`, the text, the computed position, and `rules: []` | robustness |
| `pretty` | emoji widths from emoji-regex 8.0.0 (Unicode 12) | the runtime's RGI emoji set restricted to Unicode 12 code points | every single code point measures the same (tested); emoji sequences newer than Unicode 12 or outside RGI can measure differently |
| `markdown` | `Math.max(...cells)` throws a `RangeError` for very large result sets | no limit | robustness |

## Provenance

The formats port the logic of `@stoplight/spectral-formatters` 1.6.0 and `@stoplight/path` 1.3.2 (Apache-2.0), and of chalk 4.1.2, strip-ansi 6, string-width 4.2.3, is-fullwidth-code-point 3, wrap-ansi 7, cliui 7.0.4, text-table 0.2, markdown-escape 2 and lodash's `escape` (MIT). `src/sarif-languages.ts` is the extension table of node-sarif-builder 2.0.3 (MIT), generated from its `EXTENSIONS_LANGUAGES`.
