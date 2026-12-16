// The format names and the dispatch from a name to its format.

import type { LintResult } from "../core/index.ts"
import { codeClimate } from "./code-climate.ts"
import { githubActions } from "./github.ts"
import { json } from "./json.ts"
import { junit } from "./junit.ts"
import { markdown } from "./markdown.ts"
import { sarif } from "./sarif.ts"
import { stylish } from "./stylish.ts"
import { teamcity } from "./teamcity.ts"
import { text } from "./text.ts"
import type { FormatName, FormatOptions } from "./types.ts"

type Format = (results: readonly LintResult[], options: FormatOptions) => string

const FORMATS: Readonly<Record<FormatName, Format>> = {
  json,
  stylish,
  junit,
  text,
  teamcity,
  "github-actions": githubActions,
  sarif,
  "code-climate": codeClimate,
  gitlab: codeClimate,
  markdown,
}

/** Every format name. */
export const FORMAT_NAMES: readonly FormatName[] = Object.freeze(Object.keys(FORMATS).filter(isFormatName))

/** True for the name of a format. */
export function isFormatName(name: string): name is FormatName {
  return Object.hasOwn(FORMATS, name)
}

/** The text of a format for the results, in the order given; every non-empty output ends with a line break. */
export const formatResults = (
  results: readonly LintResult[],
  format: FormatName,
  options: FormatOptions = {},
): string => FORMATS[format](results, options)
