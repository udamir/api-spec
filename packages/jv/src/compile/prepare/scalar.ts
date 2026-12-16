// Number and string keywords of a schema.

import { VOCAB_4 } from "../../core/constants.ts"
import { hasAny, numberAt, type Factory } from "../factory.ts"
import { FormatLimit, LIMIT_OPS, NUMBER_FORMATS, STRING_FORMATS, UNCHECKED_FORMATS } from "../../formats/formats.ts"
import { addIssue, NumKw, StrKw, type Raw, type SNode } from "../node.ts"

const NUMBER_KEYWORDS = ["maximum", "minimum", "exclusiveMaximum", "exclusiveMinimum", "multipleOf", "format"]
const STRING_KEYWORDS = ["maxLength", "minLength", "pattern", "format", ...LIMIT_OPS.keys()]

const formatName = (f: Factory, raw: Raw): string | null => {
  const format = raw["format"]
  return f.assertFormats && typeof format === "string" ? format : null
}

/** Draft 4: a boolean `exclusiveMaximum`/`exclusiveMinimum` needs its limit. */
const draft4Exclusive = (raw: Raw, node: SNode, k: NumKw): void => {
  k.d4ExclMax = raw["exclusiveMaximum"] === true
  k.d4ExclMin = raw["exclusiveMinimum"] === true
  for (const [excl, limit] of [
    ["exclusiveMaximum", "maximum"],
    ["exclusiveMinimum", "minimum"],
  ] as const)
    if (raw[excl] !== undefined && raw[limit] === undefined)
      addIssue(node, excl, { missing: false, message: `${excl} can only be used with ${limit}` })
}

export const prepareNumber = (f: Factory, raw: Raw, node: SNode): NumKw | null => {
  if (!hasAny(raw, NUMBER_KEYWORDS)) return null
  const k = new NumKw()
  k.maximum = numberAt(raw, "maximum")
  k.minimum = numberAt(raw, "minimum")
  if (f.vocab === VOCAB_4) draft4Exclusive(raw, node, k)
  else {
    k.exclMax = numberAt(raw, "exclusiveMaximum")
    k.exclMin = numberAt(raw, "exclusiveMinimum")
  }
  k.multipleOf = numberAt(raw, "multipleOf")
  const name = formatName(f, raw)
  k.format = name === null ? null : (NUMBER_FORMATS.get(name) ?? null)
  return k
}

/** `formatMaximum`/`formatMinimum`: the format must define `compare`; unknown and unchecked formats pass. */
const formatLimits = (f: Factory, raw: Raw, node: SNode): readonly FormatLimit[] | null => {
  const name = formatName(f, raw)
  const limits: FormatLimit[] = []
  for (const keyword of LIMIT_OPS.keys()) {
    const limit = raw[keyword]
    if (limit === undefined || name === null || typeof limit !== "string") continue
    const checker = STRING_FORMATS.get(name)
    if (checker?.compare != null) limits.push(new FormatLimit(keyword, limit, checker.compare))
    else if (checker !== undefined || NUMBER_FORMATS.has(name)) {
      const message = `"${keyword}": format "${name}" does not define "compare" function`
      addIssue(node, keyword, { missing: false, message })
    }
  }
  return limits.length > 0 ? limits : null
}

const preparePattern = (f: Factory, raw: Raw, node: SNode, k: StrKw): void => {
  const pattern = raw["pattern"]
  if (typeof pattern !== "string") return
  k.patternSrc = pattern
  const re = f.regex(pattern)
  if (typeof re === "string") addIssue(node, "pattern", { missing: false, message: re })
  else k.pattern = re
}

export const prepareString = (f: Factory, raw: Raw, node: SNode): StrKw | null => {
  if (!hasAny(raw, STRING_KEYWORDS)) return null
  const k = new StrKw()
  k.maxLength = numberAt(raw, "maxLength")
  k.minLength = numberAt(raw, "minLength")
  preparePattern(f, raw, node, k)
  const name = formatName(f, raw)
  k.format = name === null || UNCHECKED_FORMATS.has(name) ? null : (STRING_FORMATS.get(name) ?? null)
  k.limits = formatLimits(f, raw, node)
  return k
}
