// graphql-eslint's `@deprecated` rules (design chapter 16 §16.6.7, class L): `require-deprecation-reason` and
// `require-deprecation-date` (the deletion date compared with the day of the run, as graphql-eslint does).

import type { GqlDirective, GqlNode, GraphqlFacts } from "../../../core/index.ts"
import { quote } from "../messages.ts"
import { nodeRange } from "./locations.ts"
import { capitalized, getNodeName, valueOf } from "./names.ts"
import { isDirective, isNamed, parentOf } from "./nodes.ts"
import { graphqlRule, invalidOption, noOptions, type GqlCheck } from "./rule.ts"

/** Each `@deprecated` usage with the element it is written on. */
const deprecations = (facts: GraphqlFacts): { directive: GqlDirective; element: GqlNode }[] =>
  facts
    .nodes("Directive")
    .filter(isDirective)
    .filter((directive) => directive.name.value === "deprecated")
    .map((directive) => ({ directive, element: parentOf(facts, directive) }))

/** The subject of a native message: the element's name, or the usage. */
const subjectOf = (facts: GraphqlFacts, element: GqlNode): string => getNodeName(facts, element) || '"@deprecated"'

export const requireDeprecationReason = graphqlRule({
  id: "require-deprecation-reason",
  defaults: {},
  read: noOptions,
  check(check) {
    const { facts } = check
    for (const { directive, element } of deprecations(facts)) {
      const reason = directive.arguments?.find((argument) => argument.name.value === "reason")
      if (reason !== undefined && String(valueOf(reason.value)).trim() !== "") continue
      const message = check.say(
        `Deprecation reason is required for ${getNodeName(facts, element)}.`,
        `Deprecation of ${subjectOf(facts, element)} has no reason`,
      )
      check.report(directive, nodeRange(directive.name), message)
    }
  },
})

const DATE = /^\d{2}\/\d{2}\/\d{4}$/

const DEPRECATION_DATE = "require-deprecation-date"

/** The milliseconds of a `DD/MM/YYYY` date (NaN for an invalid one), as graphql-eslint parses it. */
const deletionTime = (date: string): number => {
  const [day = "", month = "", year = ""] = date.split("/")
  return Date.parse(`${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`)
}

const checkDate = (check: GqlCheck<string>, directive: GqlDirective, element: GqlNode): void => {
  const { facts } = check
  const name = getNodeName(facts, element)
  const argument = directive.arguments?.find((item) => item.name.value === check.options)
  if (argument === undefined) {
    const message = check.say(
      `Directive "@deprecated" must have a deletion date for ${name}`,
      `Deprecation of ${subjectOf(facts, element)} has no ${quote(check.options)} argument`,
    )
    check.report(directive, nodeRange(directive.name), message)
    return
  }
  const date = valueOf(argument.value)
  if (!DATE.test(String(date))) {
    const message = check.say(
      `Deletion date must be in format "DD/MM/YYYY" for ${name}`,
      `Deletion date of ${subjectOf(facts, element)} is not written as "DD/MM/YYYY"`,
    )
    check.report(directive, nodeRange(argument.value), message)
    return
  }
  const time = deletionTime(String(date))
  if (Number.isNaN(time)) {
    const message = check.say(
      `Invalid "${String(date)}" deletion date for ${name}`,
      `Deletion date ${quote(date)} of ${subjectOf(facts, element)} is not a date`,
    )
    check.report(directive, nodeRange(argument.value), message)
    return
  }
  if (Date.now() <= time || !isNamed(element)) return
  const message = check.say(
    `${name} сan be removed`,
    `${capitalized(subjectOf(facts, element))} is past its deletion date`,
  )
  check.report(element, nodeRange(element.name), message)
}

export const requireDeprecationDate = graphqlRule({
  id: DEPRECATION_DATE,
  defaults: { argumentName: "deletionDate" },
  read: (options) => {
    const name = options["argumentName"] ?? "deletionDate"
    if (typeof name !== "string") throw invalidOption(DEPRECATION_DATE, `"argumentName" must be a string`)
    return name === "" ? "deletionDate" : name
  },
  check(check) {
    for (const { directive, element } of deprecations(check.facts)) checkDate(check, directive, element)
  },
})
