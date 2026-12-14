// Spectral's `html` format: its lodash templates rendered directly.

import type { LintResult } from "../core/index.ts"

import {
  groupBySource,
  highestSeverity,
  SEVERITY_NAMES,
  startColumn,
  startLine,
  summary,
  summaryForSource,
  type SourceGroup,
} from "./group.ts"
import { PAGE_HEAD, PAGE_TAIL } from "./html-page.ts"
import type { FormatOptions } from "./types.ts"

/**
 * `&`, `<`, `>`, `"` and `'` as `&amp;`, `&lt;`, `&gt;`, `&quot;` and `&#39;`, every other character as it is: the
 * `<%- %>` delimiter of Spectral's templates (lodash 4.18.1's `escape`; reproduced, written independently, checked
 * against it).
 */
export const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")

const messageRow = (result: LintResult, index: number): string => {
  const severity = SEVERITY_NAMES[result.severity]
  const link = result.documentationUrl
    ? `<a href="${escapeHtml(result.documentationUrl)}" target="_blank">documentation</a>`
    : ""
  return (
    `<tr style="display:none" class="f-${index}">\n` +
    `    <td>${startLine(result)}:${startColumn(result)}</td>\n` +
    `    <td class="severity clr-${severity}">${severity}</td>\n` +
    `    <td>${escapeHtml(result.message)}</td>\n` +
    `    <td>${link}</td>\n` +
    `</tr>\n`
  )
}

const groupRows = ({ source, results }: SourceGroup, index: number): string => {
  const color = SEVERITY_NAMES[highestSeverity(results)]
  const header =
    `<tr class="bg-${color}" data-group="f-${index}">\n` +
    `    <th colspan="4">\n` +
    `        [+] ${escapeHtml(source)}\n` +
    `        <span>${escapeHtml(summaryForSource(results))}</span>\n` +
    `    </th>\n` +
    `</tr>\n`
  return header + results.map((result) => messageRow(result, index)).join("\n")
}

/**
 * Spectral's `html`: a page with a summary and a foldable table per source, titled "aspec Report" ("Spectral
 * Report" with `spectralCompat`). Spectral also prints ` - Generated on <date>` after the summary; fast-lint leaves
 * the date out so that the output is deterministic.
 */
export const html = (results: readonly LintResult[], options: FormatOptions): string => {
  const title = options.spectralCompat === true ? "Spectral Report" : "aspec Report"
  const color = results.length === 0 ? "success" : SEVERITY_NAMES[highestSeverity(results)]
  const groups = groupBySource(results)
  return (
    `${PAGE_HEAD.replace("{{title}}", title)}<div id="overview" class="bg-${color}">\n` +
    `    <h1>${title}</h1>\n` +
    `    <div>\n` +
    `        <span>${summary(groups) ?? ""}</span>\n` +
    `    </div>\n` +
    `</div>\n` +
    `<table>\n` +
    `    <tbody>\n` +
    `    ${groups.map(groupRows).join("\n")}\n` +
    PAGE_TAIL
  )
}
