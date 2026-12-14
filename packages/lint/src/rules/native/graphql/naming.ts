// graphql-eslint's `naming-convention` on a schema (design chapter 16 §16.6.7, class L): the kind keys and the
// certified selector subset (`selectors.ts`; any other selector is rejected at load), each node's name checked against
// its style, prefixes, suffixes and patterns, and leading or trailing underscores of every name in the document.

import { isPlainObject, type GqlName, type GqlNamed, type GqlNode, type GraphqlFacts } from "../../../core/index.ts"
import { quote } from "../messages.ts"
import { nodeRange } from "./locations.ts"
import { capitalized, displayNodeName } from "./names.ts"
import { isNamingKey, KINDS, readNaming, type Convention, type NamingOptions } from "./naming-options.ts"
import { defaultsOf, graphqlRule, type GqlCheck } from "./rule.ts"
import { isName, isNamed } from "./nodes.ts"
import type { Selector } from "./selectors.ts"

const STYLES: Readonly<Record<string, RegExp>> = {
  camelCase: /^[a-z][\dA-Za-z]*$/,
  PascalCase: /^[A-Z][\dA-Za-z]*$/,
  snake_case: /^[a-z][\d_a-z]*[\da-z]*$/,
  UPPER_CASE: /^[A-Z][\dA-Z_]*[\dA-Z]*$/,
}

interface Problem {
  readonly vendor: string
  readonly native: string
}

const isUpper = (code: number): boolean => code >= 0x41 && code <= 0x5a
const isLower = (code: number): boolean => code >= 0x61 && code <= 0x7a
const isDigit = (code: number): boolean => code >= 0x30 && code <= 0x39

const runEnd = (text: string, from: number, test: (code: number) => boolean): number => {
  let i = from
  while (i < text.length && test(text.charCodeAt(i))) i++
  return i
}

const push = (text: string, start: number, end: number, words: string[]): number => {
  words.push(text.slice(start, end))
  return end
}

/** The end of the word starting at `start` (a letter or a digit), the word added to `words`. */
const nextWord = (text: string, start: number, words: string[]): number => {
  const code = text.charCodeAt(start)
  if (isDigit(code)) return push(text, start, runEnd(text, start, isDigit), words)
  if (isLower(code)) return push(text, start, runEnd(text, start, isLower), words)
  const upper = runEnd(text, start, isUpper)
  if (!isLower(text.charCodeAt(upper))) return push(text, start, upper, words)
  // the last capital of a run starts the lower-case word after it
  if (upper - 1 > start) words.push(text.slice(start, upper - 1))
  return push(text, upper - 1, runEnd(text, upper, isLower), words)
}

/**
 * A GraphQL name (`[_A-Za-z][_0-9A-Za-z]*`) as words in lower case joined by spaces (`HTTPServer_v2` → `http server v
 * 2`): a word is a run of digits, a run of lower-case letters with at most one capital before it, or a run of capitals
 * not followed by a lower-case letter (before one, the run's last capital starts the next word); `_` only separates
 * words. graphql-eslint's `convertCase` uses `lodash.lowercase` 4.3.0; this reproduces it on GraphQL names, written
 * independently and checked against it.
 */
export const lowerCase = (text: string): string => {
  const words: string[] = []
  let i = 0
  while (i < text.length) {
    const code = text.charCodeAt(i)
    i = isUpper(code) || isLower(code) || isDigit(code) ? nextWord(text, i, words) : i + 1
  }
  return words.join(" ").toLowerCase()
}

/** graphql-eslint's `convertCase` for the styles of `naming-convention`. */
const convertCase = (style: string, text: string): string => {
  const pascal = lowerCase(text)
    .split(" ")
    .map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`)
    .join("")
  if (style === "camelCase") return `${pascal.charAt(0).toLowerCase()}${pascal.slice(1)}`
  if (style === "PascalCase") return pascal
  const snake = lowerCase(text).replace(/ /g, "_")
  return style === "UPPER_CASE" ? snake.toUpperCase() : snake
}

const required = (pattern: RegExp): Problem => ({
  vendor: `contain the required pattern: ${String(pattern)}`,
  native: `does not match ${quote(String(pattern))}`,
})

/**
 * A required pattern with named groups (`/_(?<camelCase>.+?)$/`): each group must be in the style it names and is
 * removed from the name the later checks see; the name, or the problem.
 */
const namedGroups = (name: string, pattern: RegExp): string | Problem => {
  let problem: Problem | undefined
  const replaced = name.replace(pattern, (original: string, ...args: unknown[]) => {
    // the last argument of a replacer is the groups object (the input string for a pattern without named groups)
    const groups = args.at(-1)
    for (const [style, value] of Object.entries(isPlainObject(groups) ? groups : {})) {
      if (!Object.hasOwn(STYLES, style))
        problem = {
          vendor: "Invalid case style in `requiredPatterns` option",
          native: `names the unknown case style ${quote(style)}`,
        }
      else if (value === convertCase(style, String(value))) return ""
      else problem = required(pattern)
      return original
    }
    return original
  })
  return problem ?? (replaced === name ? required(pattern) : replaced)
}

/** The name the later checks see after the required pattern, or its problem. */
const afterPattern = (name: string, pattern: RegExp | undefined): string | Problem => {
  if (pattern === undefined) return name
  if (pattern.source.includes("(?<")) return namedGroups(name, pattern)
  return pattern.test(name) ? name : required(pattern)
}

/** The `prefix` and `suffix` a name must have. */
const ownAffixProblem = (name: string, { prefix = "", suffix = "" }: Convention): Problem | undefined => {
  if (prefix !== "" && !name.startsWith(prefix))
    return { vendor: `have "${prefix}" prefix`, native: `has no ${quote(prefix)} prefix` }
  if (suffix !== "" && !name.endsWith(suffix))
    return { vendor: `have "${suffix}" suffix`, native: `has no ${quote(suffix)} suffix` }
  return undefined
}

/** The first problem of a name under a convention, as graphql-eslint's `getError` orders them. */
const problemOf = (written: string, convention: Convention): Problem | undefined => {
  const { requiredPattern, forbiddenPatterns, style } = convention
  const own = ownAffixProblem(written, convention)
  if (own !== undefined) return own
  const name = afterPattern(written, requiredPattern)
  if (typeof name !== "string") return name
  const forbidden = forbiddenPatterns?.find((pattern) => pattern.test(name))
  if (forbidden !== undefined)
    return {
      vendor: `not contain the forbidden pattern "${String(forbidden)}"`,
      native: `matches the forbidden pattern ${quote(String(forbidden))}`,
    }
  return affixProblem(name, convention) ?? styleProblem(name, style)
}

const affixProblem = (name: string, convention: Convention): Problem | undefined => {
  const { forbiddenPrefixes, forbiddenSuffixes, requiredPrefixes, requiredSuffixes } = convention
  const forbiddenPrefix = forbiddenPrefixes?.find((item) => name.startsWith(item))
  if (forbiddenPrefix !== undefined)
    return {
      vendor: `not have "${forbiddenPrefix}" prefix`,
      native: `has the forbidden prefix ${quote(forbiddenPrefix)}`,
    }
  const forbiddenSuffix = forbiddenSuffixes?.find((item) => name.endsWith(item))
  if (forbiddenSuffix !== undefined)
    return {
      vendor: `not have "${forbiddenSuffix}" suffix`,
      native: `has the forbidden suffix ${quote(forbiddenSuffix)}`,
    }
  if (requiredPrefixes !== undefined && !requiredPrefixes.some((item) => name.startsWith(item)))
    return {
      vendor: `have one of the following prefixes: ${englishList(requiredPrefixes)}`,
      native: `has none of the prefixes ${englishList(requiredPrefixes)}`,
    }
  if (requiredSuffixes !== undefined && !requiredSuffixes.some((item) => name.endsWith(item)))
    return {
      vendor: `have one of the following suffixes: ${englishList(requiredSuffixes)}`,
      native: `has none of the suffixes ${englishList(requiredSuffixes)}`,
    }
  return undefined
}

const englishList = (words: readonly string[]): string =>
  new Intl.ListFormat("en-US", { type: "disjunction" }).format(words)

const styleProblem = (name: string, style: string | undefined): Problem | undefined => {
  if (style === undefined || STYLES[style]?.test(name) !== false) return undefined
  return { vendor: `be in ${style} format`, native: `is not ${style}` }
}

/** Underscores a name may keep (`allowLeadingUnderscore`, `allowTrailingUnderscore`). */
const trimmed = (name: string, options: NamingOptions): string => {
  const leading = options.allowLeadingUnderscore ? name.replace(/^_+/, "") : name
  return options.allowTrailingUnderscore ? leading.replace(/_+$/, "") : leading
}

const checkNode = (
  check: GqlCheck<NamingOptions>,
  node: GqlNamed,
  convention: Convention,
  ignored: Set<GqlName>,
): void => {
  const name = trimmed(node.name.value, check.options)
  if (convention.ignorePattern !== undefined && convention.ignorePattern.test(name)) {
    ignored.add(node.name)
    return
  }
  const problem = problemOf(name, convention)
  if (problem === undefined) return
  const subject = capitalized(displayNodeName(node))
  check.report(
    node,
    nodeRange(node.name),
    check.say(`${subject} should ${problem.vendor}`, `${subject} ${problem.native}`),
  )
}

/** The nodes a selector names, each once, in document order per kind. */
const selected = (facts: GraphqlFacts, selector: Selector): GqlNode[] =>
  (selector.kinds ?? KINDS).flatMap((kind) => {
    const known = KINDS.find((item) => item.toLowerCase() === kind.toLowerCase())
    return known === undefined ? [] : facts.nodes(known).filter((node) => selector.matches(node, facts))
  })

const checkUnderscores = (check: GqlCheck<NamingOptions>, ignored: Set<GqlName>): void => {
  const { allowLeadingUnderscore, allowTrailingUnderscore } = check.options
  for (const name of check.facts.nodes("Name").filter(isName)) {
    if (ignored.has(name)) continue
    if (!allowLeadingUnderscore && name.value.startsWith("_"))
      check.report(
        name,
        nodeRange(name),
        check.say("Leading underscores are not allowed", `Name ${quote(name.value)} starts with an underscore`),
      )
    if (!allowTrailingUnderscore && name.value.endsWith("_"))
      check.report(
        name,
        nodeRange(name),
        check.say("Trailing underscores are not allowed", `Name ${quote(name.value)} ends with an underscore`),
      )
  }
}

export const namingConvention = graphqlRule({
  id: "naming-convention",
  defaults: defaultsOf({ types: undefined, allowLeadingUnderscore: false, allowTrailingUnderscore: false }, KINDS),
  accepts: isNamingKey,
  read: readNaming,
  check(check) {
    const { facts, options } = check
    const ignored = new Set<GqlName>()
    for (const [selector, convention] of options.selectors)
      for (const node of selected(facts, selector)) if (isNamed(node)) checkNode(check, node, convention, ignored)
    checkUnderscores(check, ignored)
  },
})
