// Public types of the reporters. Types only.

import type { SeverityNumber } from "../core/index.ts"

/** The output formats (`--format`). `gitlab` is an alias of `code-climate`. */
export type FormatName =
  | "json"
  | "stylish"
  | "junit"
  | "text"
  | "teamcity"
  | "github-actions"
  | "sarif"
  | "code-climate"
  | "gitlab"
  | "markdown"

/** What the reporters know about one rule of the configuration. */
export interface RuleMeta {
  /** The rule name, as results carry it in `code`. */
  readonly name: string
  /** The tool the rule belongs to, as results carry it in `tool`; absent for a rule of the native engine. */
  readonly tool?: string | undefined
  /** One line: what the rule checks (SARIF `shortDescription`, TeamCity inspection type description). */
  readonly description?: string | undefined
  /** The rule's own documentation URL: SARIF `helpUri`, and the link in `markdown` and `github-actions`. */
  readonly documentationUrl?: string | undefined
  /** The documentation URL of the rule set that owns the rule: the link is `<url>#<name>` when the rule has none. */
  readonly rulesetDocumentationUrl?: string | undefined
}

/**
 * Options of `formatResults`. One options object (extension point, design §16.4.8): new optional fields are minor, their
 * default keeps the previous behaviour.
 */
export interface FormatOptions {
  /** `junit` lists the results of this severity or more severe. Default 0 (error). */
  readonly failSeverity?: SeverityNumber | undefined
  /** Base directory of the paths every format but `json` prints: absolute file paths below it print relative, with `/`. */
  readonly cwd?: string | undefined
  /** ANSI colours in `stylish`. Default false. */
  readonly color?: boolean | undefined
  /** The rules of the configuration: rule descriptions and documentation links. */
  readonly rules?: readonly RuleMeta[] | undefined
  /** SARIF `tool.driver.version` of the native engine's run; omitted when absent. */
  readonly toolVersion?: string | undefined
  /** SARIF `tool.driver.informationUri` of the native engine's run; omitted when absent. */
  readonly toolInformationUri?: string | undefined
}
