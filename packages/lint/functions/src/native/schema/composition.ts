// `no-illogical-composition-keywords`: `allOf`, `anyOf` and `oneOf` that cannot mean what they say (Redocly CLI
// 2.87.0, MIT): fewer than two members, empty or duplicate members, inline members a discriminator cannot select, a
// nullable `oneOf` with a nullable member, and `oneOf` members that can match the same value. Native behaviour is
// Redocly's; the Redocly profile adds its `x-webhooks` vendor facet.

import { getProp, isPlainObject, type JsonObject, type NativeRule } from "@aspec/lint-core"
import { equal } from "@aspec/jv"
import { allowsNull, overlapReason, type Overlap } from "./composition-overlap.ts"
import { hasVendorFacet, noOptions, PLAIN, type NativeRuleImplementation } from "./implementation.ts"
import { isRef, resolveRef } from "./resolve.ts"
import type { Checked, SiteState, WrittenRefs } from "./sites.ts"
import { portedSiteRule } from "./tree-sites.ts"
import { REDOCLY_DOCS } from "./values.ts"
import { quote } from "../messages.ts"

type Keyword = "allOf" | "anyOf" | "oneOf"

interface Composition {
  /** Redocly's wording (else fast-lint's, `docs/rule-messages.md`). */
  readonly redocly: boolean
  readonly site: Checked
  readonly keyword: Keyword
  readonly members: readonly unknown[]
  readonly root: unknown
}

const resolved = (root: unknown, member: unknown): JsonObject | undefined => {
  const value = isRef(member) ? resolveRef(root, member).value : member
  return isPlainObject(value) ? value : undefined
}

/** The messages of each check: Redocly's, and fast-lint's. */
const WORDS = {
  redocly: {
    single: (keyword: string, one: boolean) =>
      `\`${keyword}\` should have at least two schemas.${one ? " Use the schema directly instead." : ""}`,
    empty: (keyword: string) => `Schema in \`${keyword}\` is empty, so it matches any value.`,
    duplicate: (keyword: string, position: number) =>
      `Schema in \`${keyword}\` duplicates the schema at position ${position}.`,
    inline: (keyword: string) =>
      `Schema in \`${keyword}\` is inline, so the \`discriminator\` cannot select it. Use a \`$ref\` to a named schema.`,
    nulls:
      "The schema and a schema in `oneOf` both accept `null`, so nothing decides which one applies to a null value.",
    overlap: (left: string, right: string, reason: string) =>
      `Schemas in \`oneOf\` must be mutually exclusive. Found overlapping schemas: ${left} and ${right}. ${reason}`,
  },
  native: {
    single: (keyword: string, one: boolean) =>
      one ? `${quote(keyword)} has only one schema; use the schema directly` : `${quote(keyword)} has no schemas`,
    empty: (keyword: string) => `Schema in ${quote(keyword)} is empty and matches any value`,
    duplicate: (keyword: string, position: number) =>
      `Schema in ${quote(keyword)} duplicates the schema at position ${position}`,
    inline: (keyword: string) =>
      `Inline schema in ${quote(keyword)} cannot be selected by the "discriminator"; use a "$ref"`,
    nulls: 'Both the schema and a schema in its "oneOf" accept null',
    overlap: (left: string, right: string, reason: string) =>
      `${left.charAt(0).toUpperCase()}${left.slice(1)} and ${right} in "oneOf" overlap: ${reason}`,
  },
} as const

const wordsOf = (composition: Composition) => (composition.redocly ? WORDS.redocly : WORDS.native)

const single = (composition: Composition): void => {
  const { site, keyword, members } = composition
  site.report([keyword], wordsOf(composition).single(keyword, members.length === 1), { onKey: true })
}

const empty = (composition: Composition): void =>
  composition.members.forEach((member, index) => {
    if (isPlainObject(member) && Object.keys(member).length === 0)
      composition.site.report([composition.keyword, index], wordsOf(composition).empty(composition.keyword))
  })

const duplicates = (composition: Composition): void => {
  const { site, keyword, members } = composition
  for (let index = 1; index < members.length; index++) {
    const first = members.findIndex((other) => equal(other, members[index]))
    if (first < index) site.report([keyword, index], wordsOf(composition).duplicate(keyword, first + 1))
  }
}

const inline = (composition: Composition): void =>
  composition.members.forEach((member, index) => {
    if (isRef(member) || (isPlainObject(member) && "$id" in member)) return
    composition.site.report([composition.keyword, index], wordsOf(composition).inline(composition.keyword))
  })

/** A member as the message names it: its `$ref` as written, its title, or its position. */
const describe = (composition: Composition, index: number, written: WrittenRefs): string => {
  const member = composition.members[index]
  const name = (text: string): string => (composition.redocly ? `\`${text}\`` : `schema ${quote(text)}`)
  if (isRef(member)) return name(written(index) ?? String(member["$ref"]))
  const title = getProp(member, "title")
  return typeof title === "string" && title !== "" ? name(title) : `schema at position ${index + 1}`
}

/** The pairs of `oneOf` members that can match the same value, with the reason. */
const overlaps = (composition: Composition, overlap: Overlap): [number, number, string][] => {
  const { members, root } = composition
  const schemas = members.map((member) => resolved(root, member))
  const found: [number, number, string][] = []
  for (let left = 0; left < schemas.length - 1; left++) {
    for (let right = left + 1; right < schemas.length; right++) {
      const a = schemas[left]
      const b = schemas[right]
      if (a === undefined || b === undefined || equal(members[left], members[right])) continue
      const reason = overlapReason(a, b, overlap)
      if (reason !== null) found.push([left, right, reason])
    }
  }
  return found
}

/** Overlapping members are named by their `$ref` as written, which the site knows after visiting them. */
const ambiguous = (composition: Composition, overlap: Overlap): void => {
  const found = overlaps(composition, overlap)
  if (found.length === 0) return
  composition.site.withRefs("oneOf", (site, written) => {
    for (const [left, right, reason] of found) {
      const words = wordsOf(composition).overlap(
        describe(composition, left, written),
        describe(composition, right, written),
        reason,
      )
      site.report(["oneOf"], words, { onKey: true })
    }
  })
}

const checkAllOf = (composition: Composition): void => {
  const { site, members, root } = composition
  const lone =
    members.length === 1 &&
    Object.keys(site.value).length === 1 &&
    !isPlainObject(resolved(root, members[0])?.["discriminator"])
  if (members.length === 0 || lone) single(composition)
  empty(composition)
  duplicates(composition)
}

const checkAlternatives = (composition: Composition): void => {
  const { site, keyword, members } = composition
  const discriminator = site.value["discriminator"]
  const discriminated = isPlainObject(discriminator)
  if (members.length < 2 && !discriminated) single(composition)
  empty(composition)
  duplicates(composition)
  if (discriminated) inline(composition)
  if (keyword !== "oneOf") return
  if (allowsNull(site.value) && members.some((member) => allowsNull(resolved(composition.root, member) ?? {})))
    site.report(["oneOf"], wordsOf(composition).nulls, { onKey: true })
  ambiguous(composition, {
    root: composition.root,
    discriminator: discriminated ? discriminator : undefined,
    reportGap: site.version !== "oas3_2",
    redocly: composition.redocly,
  })
}

const check = (site: Checked, redocly: boolean): void => {
  const root = site.root
  for (const keyword of ["allOf", "anyOf", "oneOf"] as const) {
    const members = site.value[keyword]
    if (!Array.isArray(members)) continue
    const composition: Composition = { redocly, site, keyword, members, root }
    if (keyword === "allOf") checkAllOf(composition)
    else checkAlternatives(composition)
  }
}

export const noIllogicalCompositionKeywords: NativeRuleImplementation = {
  ...PLAIN,
  families: ["openapi"],
  create: (request): NativeRule<SiteState> => {
    noOptions("no-illogical-composition-keywords", request.options)
    return portedSiteRule({
      name: "no-illogical-composition-keywords",
      kinds: ["oas:Schema"],
      families: ["openapi"],
      documentationUrl: `${REDOCLY_DOCS}/oas/no-illogical-composition-keywords`,
      xWebhooks: hasVendorFacet(request, "x-webhooks"),
      refs: true,
      check: (site) => check(site, request.profile === "redocly"),
    })
  },
}
