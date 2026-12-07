// The `junit` format: Spectral's layout, valid XML by default; byte parity with Spectral with `spectralCompat`.

import type { LintResult } from "@api-spec/lint-core"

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

/** U+FFFD, written for characters XML 1.0 cannot represent (C0 controls other than tab and line breaks, U+FFFE/F, lone surrogates). */
const REPLACEMENT = "\uFFFD"

/** A BMP character (or lone surrogate) that XML 1.0's `Char` production allows. */
const legal = (char: string): boolean => {
  const code = char.charCodeAt(0)
  if (code < 0x20) return code === 0x09 || code === 0x0a || code === 0x0d
  return !(code >= 0xd800 && code <= 0xdfff) && code !== 0xfffe && code !== 0xffff
}

/** Spectral's `xmlEscape`: markup characters as entities, controls and BMP non-ASCII as decimal references. */
export const xmlEscape = (value: string): string =>
  // oxlint-disable-next-line no-control-regex -- Spectral escapes control characters
  value.replace(/[<>&"'\x00-\x1F\x7F\u0080-\uFFFF]/gu, (char) => XML_ENTITIES[char] ?? `&#${char.charCodeAt(0)};`)

/** `xmlEscape` for valid XML: a character XML 1.0 cannot hold becomes U+FFFD's reference. */
export const xmlEscapeValid = (value: string): string =>
  // oxlint-disable-next-line no-control-regex -- control characters are escaped
  value.replace(/[<>&"'\x00-\x1F\x7F\u0080-\uFFFF]/gu, (char) => {
    const entity = XML_ENTITIES[char]
    if (entity !== undefined) return entity
    return `&#${legal(char) ? char.charCodeAt(0) : REPLACEMENT.charCodeAt(0)};`
  })

/** Text inside CDATA: every `]]>` split; characters XML 1.0 cannot hold become U+FFFD. */
const cdataValid = (text: string): string =>
  // oxlint-disable-next-line no-control-regex -- control characters are replaced
  text.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]|\p{Cs}/gu, REPLACEMENT).replaceAll("]]>", "]]]]><![CDATA[>")

/** Only the first `]]>` is split, as in Spectral. */
const cdataCompat = (text: string): string => text.replace("]]>", "]]]]><![CDATA[>")

type Frame = (message: string, path: string) => string

/** How one mode writes names and text. */
interface Dialect {
  readonly prefix: string
  readonly attribute: (value: string) => string
  /** Sources and rule codes (Spectral writes them unescaped). */
  readonly name: (value: string) => string
  /** The CDATA body `frame(message, path)`; Spectral splits a `]]>` of the message and of the path separately. */
  readonly body: (message: string, path: string, frame: Frame) => string
}

const VALID: Dialect = {
  prefix: "aspec",
  attribute: xmlEscapeValid,
  name: xmlEscapeValid,
  body: (message, path, frame) => cdataValid(frame(message, path)),
}
const COMPAT: Dialect = {
  prefix: "org.spectral",
  attribute: xmlEscape,
  name: (value) => value,
  body: (message, path, frame) => frame(cdataCompat(message), cdataCompat(path)),
}

const testcase = (result: LintResult, classname: string, dialect: Dialect): string => {
  const path = escapedPointer(result.path)
  // The pointer is never empty (`#` for the root), so Spectral always appends it.
  const name = `${dialect.prefix}.${dialect.name(result.code)}(${dialect.attribute(path)})`
  const documentation = result.documentationUrl ? `, ${result.documentationUrl}` : ""
  return (
    `<testcase time="0" name="${name}" classname="${dialect.name(classname)}">` +
    `<failure message="${dialect.attribute(result.message)}"><![CDATA[` +
    dialect.body(
      result.message,
      path,
      (message, at) =>
        `line ${startLine(result)}, col ${startColumn(result)}, ${message} (${result.code}) at path ${at}${documentation}`,
    ) +
    `]]></failure></testcase>\n`
  )
}

/** The source without its extension (the class name of the test cases). */
const className = (source: string): string => {
  const extension = stoplightExtname(source)
  return extension !== "" && source.endsWith(extension) ? source.slice(0, -extension.length) : source
}

/**
 * `junit`: a test suite per source with a failing test case per result of `failSeverity` (default error) or more
 * severe. Valid XML with aspec lint's names; with `spectralCompat`, Spectral's output (sources and codes unescaped,
 * only the first `]]>` split, `org.spectral`).
 */
export const junit = (results: readonly LintResult[], options: FormatOptions): string => {
  const failSeverity = options.failSeverity ?? 0
  const dialect = options.spectralCompat === true ? COMPAT : VALID
  let output = '<?xml version="1.0" encoding="utf-8"?>\n<testsuites>\n'
  for (const { source, results: list } of groupBySource(results)) {
    const failing = list.filter((result) => result.severity <= failSeverity)
    const classname = className(source)
    output += `<testsuite package="${dialect.prefix}" time="0" tests="${failing.length}" errors="0" failures="${failing.length}" name="${dialect.name(source)}">\n`
    for (const result of failing) output += testcase(result, classname, dialect)
    output += "</testsuite>\n"
  }
  return `${output}</testsuites>\n`
}
