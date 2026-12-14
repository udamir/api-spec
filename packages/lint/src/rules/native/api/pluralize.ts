// `isSingular` of the `pluralize` package, as Redocly 2.87.0 runs it for `path-segment-plural`.

import pluralize from "pluralize"

/** Whether `word` is singular by pluralize's irregular words, singularization rules and uncountable words. */
export const isSingular = (word: string): boolean => pluralize.isSingular(word)
