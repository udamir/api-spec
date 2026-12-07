// isSingular of pluralize 8.0.0 (Blake Embrey, MIT; see NOTICE), as Redocly 2.87.0 bundles it for
// `path-segment-plural`: the irregular words, the singularization rules and the uncountable words, unchanged.
// oxlint-disable no-useless-escape -- the expressions as pluralize writes them

/** Irregular words: singular, plural. */
const IRREGULAR: readonly (readonly [string, string])[] = [
  ["I", "we"],
  ["me", "us"],
  ["he", "they"],
  ["she", "they"],
  ["them", "them"],
  ["myself", "ourselves"],
  ["yourself", "yourselves"],
  ["itself", "themselves"],
  ["herself", "themselves"],
  ["himself", "themselves"],
  ["themself", "themselves"],
  ["is", "are"],
  ["was", "were"],
  ["has", "have"],
  ["this", "these"],
  ["that", "those"],
  ["echo", "echoes"],
  ["dingo", "dingoes"],
  ["volcano", "volcanoes"],
  ["tornado", "tornadoes"],
  ["torpedo", "torpedoes"],
  ["genus", "genera"],
  ["viscus", "viscera"],
  ["stigma", "stigmata"],
  ["stoma", "stomata"],
  ["dogma", "dogmata"],
  ["lemma", "lemmata"],
  ["schema", "schemata"],
  ["anathema", "anathemata"],
  ["ox", "oxen"],
  ["axe", "axes"],
  ["die", "dice"],
  ["yes", "yeses"],
  ["foot", "feet"],
  ["eave", "eaves"],
  ["goose", "geese"],
  ["tooth", "teeth"],
  ["quiz", "quizzes"],
  ["human", "humans"],
  ["proof", "proofs"],
  ["carve", "carves"],
  ["valve", "valves"],
  ["looey", "looies"],
  ["thief", "thieves"],
  ["groove", "grooves"],
  ["pickaxe", "pickaxes"],
  ["passerby", "passersby"],
]

/** Singularization rules, applied last to first. */
const SINGULAR_RULES: readonly (readonly [RegExp, string])[] = [
  [/s$/i, ""],
  [/(ss)$/i, "$1"],
  [/(wi|kni|(?:after|half|high|low|mid|non|night|[^\w]|^)li)ves$/i, "$1fe"],
  [/(ar|(?:wo|[ae])l|[eo][ao])ves$/i, "$1f"],
  [/ies$/i, "y"],
  [/\b([pl]|zomb|(?:neck|cross)?t|coll|faer|food|gen|goon|group|lass|talk|goal|cut)ies$/i, "$1ie"],
  [/\b(mon|smil)ies$/i, "$1ey"],
  [/\b((?:tit)?m|l)ice$/i, "$1ouse"],
  [/(seraph|cherub)im$/i, "$1"],
  [/(x|ch|ss|sh|zz|tto|go|cho|alias|[^aou]us|t[lm]as|gas|(?:her|at|gr)o|[aeiou]ris)(?:es)?$/i, "$1"],
  [/(analy|diagno|parenthe|progno|synop|the|empha|cri|ne)(?:sis|ses)$/i, "$1sis"],
  [/(movie|twelve|abuse|e[mn]u)s$/i, "$1"],
  [/(test)(?:is|es)$/i, "$1is"],
  [/(alumn|syllab|vir|radi|nucle|fung|cact|stimul|termin|bacill|foc|uter|loc|strat)(?:us|i)$/i, "$1us"],
  [/(agend|addend|millenni|dat|extrem|bacteri|desiderat|strat|candelabr|errat|ov|symposi|curricul|quor)a$/i, "$1um"],
  [/(apheli|hyperbat|periheli|asyndet|noumen|phenomen|criteri|organ|prolegomen|hedr|automat)a$/i, "$1on"],
  [/(alumn|alg|vertebr)ae$/i, "$1a"],
  [/(cod|mur|sil|vert|ind)ices$/i, "$1ex"],
  [/(matr|append)ices$/i, "$1ix"],
  [/(pe)(rson|ople)$/i, "$1rson"],
  [/(child)ren$/i, "$1"],
  [/(eau)x?$/i, "$1"],
  [/men$/i, "man"],
]

/** Uncountable words and patterns (a pattern also singularizes to itself). */
const UNCOUNTABLE: readonly (string | RegExp)[] = [
  "adulthood",
  "advice",
  "agenda",
  "aid",
  "aircraft",
  "alcohol",
  "ammo",
  "analytics",
  "anime",
  "athletics",
  "audio",
  "bison",
  "blood",
  "bream",
  "buffalo",
  "butter",
  "carp",
  "cash",
  "chassis",
  "chess",
  "clothing",
  "cod",
  "commerce",
  "cooperation",
  "corps",
  "debris",
  "diabetes",
  "digestion",
  "elk",
  "energy",
  "equipment",
  "excretion",
  "expertise",
  "firmware",
  "flounder",
  "fun",
  "gallows",
  "garbage",
  "graffiti",
  "hardware",
  "headquarters",
  "health",
  "herpes",
  "highjinks",
  "homework",
  "housework",
  "information",
  "jeans",
  "justice",
  "kudos",
  "labour",
  "literature",
  "machinery",
  "mackerel",
  "mail",
  "media",
  "mews",
  "moose",
  "music",
  "mud",
  "manga",
  "news",
  "only",
  "personnel",
  "pike",
  "plankton",
  "pliers",
  "police",
  "pollution",
  "premises",
  "rain",
  "research",
  "rice",
  "salmon",
  "scissors",
  "series",
  "sewage",
  "shambles",
  "shrimp",
  "software",
  "species",
  "staff",
  "swine",
  "tennis",
  "traffic",
  "transportation",
  "trout",
  "tuna",
  "wealth",
  "welfare",
  "whiting",
  "wildebeest",
  "wildlife",
  "you",
  /pok[eé]mon$/i,
  /[^aeiou]ese$/i,
  /deer$/i,
  /fish$/i,
  /measles$/i,
  /o[iu]s$/i,
  /pox$/i,
  /sheep$/i,
]

const irregularSingles = new Map(IRREGULAR.map(([single, plural]) => [single.toLowerCase(), plural.toLowerCase()]))
const irregularPlurals = new Map(IRREGULAR.map(([single, plural]) => [plural.toLowerCase(), single.toLowerCase()]))
const uncountables = new Set(
  UNCOUNTABLE.filter((item): item is string => typeof item === "string").map((item) => item.toLowerCase()),
)
const rules: readonly (readonly [RegExp, string])[] = [
  ...SINGULAR_RULES,
  ...UNCOUNTABLE.filter((item): item is RegExp => typeof item !== "string").map((item): readonly [RegExp, string] => [
    item,
    "$0",
  ]),
]

/** pluralize's `interpolate`: `$1` … from the match (an unmatched group as nothing). */
const interpolate = (text: string, args: readonly unknown[]): string =>
  text.replace(/\$(\d{1,2})/g, (_, index: string) => args.slice(Number(index), Number(index) + 1).join(""))

/**
 * pluralize's `replace` of a word by a rule. `isSingular` lower-cases the word first and every replacement is lower
 * case, so pluralize's case restoration is the identity here; no singular rule matches an empty string.
 */
const replace = (word: string, [pattern, replacement]: readonly [RegExp, string]): string =>
  word.replace(pattern, (match: string, ...rest: unknown[]) => interpolate(replacement, [match, ...rest.slice(0, -2)]))

/** pluralize's `sanitizeWord`: the word after the last rule that matches (uncountables unchanged). */
const sanitize = (token: string, word: string): string => {
  if (token.length === 0 || uncountables.has(token)) return word
  const rule = rules.findLast(([pattern]) => pattern.test(word))
  return rule === undefined ? word : replace(word, rule)
}

/** pluralize's `isSingular`. */
export const isSingular = (word: string): boolean => {
  const token = word.toLowerCase()
  if (irregularSingles.has(token)) return true
  if (irregularPlurals.has(token)) return false
  return sanitize(token, token) === token
}
