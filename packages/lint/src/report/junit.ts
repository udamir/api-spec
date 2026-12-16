// `junit`: JUnit XML as CI servers read it. `<testsuites>` holds a `<testsuite>` per source (in the order of its first
// result), each result at or above `failSeverity` a `<testcase>` with one `<failure>`; results below it are left out.
// `classname` is the source's path, `name` the rule and position; the failure's `message` is the result's message,
// `type` its severity, its text the location, the JSON pointer of the path and the message.
//
// XML 1.0 escaping: `&`, `<`, `>` as entities everywhere, `"` in attribute values, tab, LF and CR in attribute values
// as character references (so attribute normalisation keeps them), CR in text as a reference (so end-of-line handling
// keeps it); characters XML 1.0 does not allow (C0 controls but tab, LF and CR, lone surrogates, U+FFFE, U+FFFF) are
// replaced by U+FFFD.

import type { LintResult } from "../core/index.ts"
import { groupBySource, ruleLabel, SEVERITY_NAMES } from "./group.ts"
import { displayPath, NO_SOURCE, pointer, position, resultPath } from "./location.ts"
import type { FormatOptions } from "./types.ts"

const NOT_XML =
  // oxlint-disable-next-line no-control-regex -- the class lists the characters XML 1.0 excludes
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g

const legal = (value: string): string => value.replace(NOT_XML, "\uFFFD")

const escapeMarkup = (value: string): string =>
  legal(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")

/** Escapes an attribute value (written in double quotes). */
const attributeValue = (value: string): string =>
  escapeMarkup(value)
    .replaceAll('"', "&quot;")
    .replaceAll("\t", "&#9;")
    .replaceAll("\n", "&#10;")
    .replaceAll("\r", "&#13;")

/** Escapes element text. */
const elementText = (value: string): string => escapeMarkup(value).replaceAll("\r", "&#13;")

const attributes = (entries: readonly (readonly [string, string | number])[]): string =>
  entries.map(([name, value]) => ` ${name}="${attributeValue(String(value))}"`).join("")

const counts = (count: number): [string, number][] => [
  ["tests", count],
  ["failures", count],
  ["errors", 0],
]

const testcase = (result: LintResult, path: string): string[] => {
  const where = `${path}:${position(result)} ${pointer(result.path)}`
  return [
    `    <testcase${attributes([
      ["classname", path],
      ["name", `${ruleLabel(result)} at ${position(result)}`],
    ])}>`,
    `      <failure${attributes([
      ["message", result.message],
      ["type", SEVERITY_NAMES[result.severity]],
    ])}>${elementText(`${where}\n${result.message}`)}</failure>`,
    "    </testcase>",
  ]
}

export const junit = (results: readonly LintResult[], options: FormatOptions): string => {
  const failSeverity = options.failSeverity ?? 0
  const failing = results.filter((result) => result.severity <= failSeverity)
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<testsuites${attributes([["name", "aspec lint"], ...counts(failing.length)])}>`,
  ]
  for (const group of groupBySource(failing)) {
    const name = group.source === undefined ? NO_SOURCE : displayPath(group.source, options.cwd)
    lines.push(`  <testsuite${attributes([["name", name], ...counts(group.results.length)])}>`)
    for (const result of group.results) lines.push(...testcase(result, resultPath(result, options.cwd)))
    lines.push("  </testsuite>")
  }
  lines.push("</testsuites>")
  return `${lines.join("\n")}\n`
}
