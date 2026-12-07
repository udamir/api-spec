// Public types of the reporters. Types only.

import type { SeverityNumber } from "@api-spec/lint-core"

/** The output formats, with Spectral CLI's names (`--format`). `gitlab` is an alias of `code-climate`. */
export type FormatName =
  | "json"
  | "stylish"
  | "junit"
  | "html"
  | "text"
  | "teamcity"
  | "pretty"
  | "github-actions"
  | "sarif"
  | "code-climate"
  | "gitlab"
  | "markdown"

/** What the reporters know about one rule of the ruleset (Spectral reads it from its `Ruleset`). */
export interface RuleMeta {
  /** The rule name, as results carry it in `code`. */
  readonly name: string
  /** SARIF `shortDescription`; `No description.` when absent. */
  readonly description?: string | undefined
  /** The rule's own documentation URL: SARIF `helpUri`, and the link in `markdown` and `github-actions`. */
  readonly documentationUrl?: string | undefined
  /** The documentation URL of the ruleset that owns the rule: `markdown` and `github-actions` link `<url>#<name>` when the rule has none. */
  readonly rulesetDocumentationUrl?: string | undefined
}

/**
 * Options of `formatResults`. One options object (extension point, design §16.4.8): new optional fields are minor, their
 * default keeps the previous behaviour.
 */
export interface FormatOptions {
  /** `junit` lists the results of this severity or more severe (Spectral's `--fail-severity`). Default 0 (error). */
  readonly failSeverity?: SeverityNumber | undefined
  /** Base directory of the relative paths that `github-actions`, `sarif`, `code-climate` and `gitlab` print. Absent: absolute sources stay absolute. */
  readonly cwd?: string | undefined
  /** ANSI colours in `stylish` and `pretty` (chalk's output). Default false. */
  readonly color?: boolean | undefined
  /** Terminal width for `pretty` (Spectral reads `process.stdout.columns`). Absent: the layout Spectral prints when stdout is not a terminal. */
  readonly width?: number | undefined
  /** The rules of the ruleset in ruleset order: SARIF `rules`, documentation links of `markdown` and `github-actions`. */
  readonly rules?: readonly RuleMeta[] | undefined
  /** SARIF `tool.driver.version`; omitted when absent. */
  readonly toolVersion?: string | undefined
  /** SARIF `tool.driver.informationUri`; omitted when absent. */
  readonly toolInformationUri?: string | undefined
  /**
   * Byte parity with Spectral 6.17.1's formatters (`@stoplight/spectral-formatters` 1.6.0), quirks included: unescaped
   * sources in `junit` and `teamcity`, Spectral's names, partial workflow-command escaping, the `stylish` digit rewrite,
   * `markdown`'s padding (README "Spectral compatibility mode"). Default false: correct output.
   */
  readonly spectralCompat?: boolean | undefined
}
