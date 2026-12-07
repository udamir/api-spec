// The format table and the entry point.

import type { LintResult } from "@api-spec/lint-core"

import { html } from "./html.ts"
import { junit } from "./junit.ts"
import { codeClimate, githubActions, json, teamcity, text } from "./machine.ts"
import { markdown } from "./markdown.ts"
import { sarif } from "./sarif.ts"
import { pretty, stylish } from "./stylish.ts"
import type { FormatName, FormatOptions } from "./types.ts"

type Formatter = (results: readonly LintResult[], options: FormatOptions) => string

const FORMATTERS: Readonly<Record<FormatName, Formatter>> = {
  json,
  stylish,
  junit,
  html,
  text,
  teamcity,
  pretty,
  "github-actions": githubActions,
  sarif,
  "code-climate": codeClimate,
  gitlab: codeClimate,
  markdown,
}

/** Every format name, in Spectral CLI's order. */
export const FORMAT_NAMES: readonly FormatName[] = Object.freeze(Object.keys(FORMATTERS).filter(isFormatName))

/** True for the names of `FORMAT_NAMES`. */
export function isFormatName(name: string): name is FormatName {
  return Object.hasOwn(FORMATTERS, name)
}

/**
 * Formats `results` (in the order given; the formats do not sort, except `markdown` by line within a source) as
 * Spectral 6.17.1's formatter of the same name does. The output has no trailing newline unless Spectral writes one.
 */
export const formatResults = (
  results: readonly LintResult[],
  format: FormatName,
  options: FormatOptions = {},
): string => FORMATTERS[format](results, options)
