// Spectral's `junit` format.

import type { LintResult } from "@fast-lint/core"

import { groupBySource, startColumn, startLine } from "./group.ts"
import { stoplightExtname } from "./paths.ts"
import { escapedPointer } from "./pointer.ts"
import type { FormatOptions } from "./types.ts"

const XML_ENTITIES: Readonly<Record<string, string>> = {
  "<": "&lt;",
  ">": "&gt;",
  "&": "&amp;",
  '"': "&quot;",
  "'": "&apos;",
}

/** Spectral's `xmlEscape`: markup characters as entities, controls and BMP non-ASCII as decimal references. */
export const xmlEscape = (value: string): string =>
  // oxlint-disable-next-line no-control-regex -- Spectral escapes control characters
  value.replace(/[<>&"'\x00-\x1F\x7F\u0080-\uFFFF]/gu, (char) => XML_ENTITIES[char] ?? `&#${char.charCodeAt(0)};`)

/** Only the first `]]>` is split, as in Spectral. */
const prepareForCdata = (text: string): string => text.replace("]]>", "]]]]><![CDATA[>")

const testcase = (result: LintResult, classname: string): string => {
  const path = escapedPointer(result.path)
  // The pointer is never empty (`#` for the root), so Spectral always appends it.
  const name = `org.spectral.${result.code}(${xmlEscape(path)})`
  const documentation = result.documentationUrl ? `, ${result.documentationUrl}` : ""
  return (
    `<testcase time="0" name="${name}" classname="${classname}">` +
    `<failure message="${xmlEscape(result.message)}"><![CDATA[` +
    `line ${startLine(result)}, col ${startColumn(result)}, ${prepareForCdata(result.message)} (${result.code}) ` +
    `at path ${prepareForCdata(path)}${documentation}]]></failure></testcase>\n`
  )
}

/** The source without its extension (the class name of the test cases). */
const className = (source: string): string => {
  const extension = stoplightExtname(source)
  return extension !== "" && source.endsWith(extension) ? source.slice(0, -extension.length) : source
}

/**
 * Spectral's `junit`: a test suite per source with a failing test case per result of `failSeverity` (default error) or
 * more severe. Sources and codes are written unescaped, as Spectral writes them.
 */
export const junit = (results: readonly LintResult[], options: FormatOptions): string => {
  const failSeverity = options.failSeverity ?? 0
  let output = '<?xml version="1.0" encoding="utf-8"?>\n<testsuites>\n'
  for (const { source, results: list } of groupBySource(results)) {
    const failing = list.filter((result) => result.severity <= failSeverity)
    const classname = className(source)
    output += `<testsuite package="org.spectral" time="0" tests="${failing.length}" errors="0" failures="${failing.length}" name="${source}">\n`
    for (const result of failing) output += testcase(result, classname)
    output += "</testsuite>\n"
  }
  return `${output}</testsuites>\n`
}
