// `no-illogical-composition-keywords`: `allOf`, `anyOf` and `oneOf` that cannot mean what they say (Redocly CLI
// 2.87.0, MIT): fewer than two members, empty or duplicate members, inline members a discriminator cannot select, a
// nullable `oneOf` with a nullable member, and `oneOf` members that can match the same value. Native behaviour is
// Redocly's; the Redocly profile adds its `x-webhooks` vendor facet.

import { getProp, isPlainObject, type JsonObject, type NativeRule, type NativeRuleContext } from "@fast-lint/core"
import { equal } from "@fast-lint/validator"
import { allowsNull, overlapReason, type Overlap } from "./composition-overlap.ts"
import { hasVendorFacet, noOptions, PLAIN, type NativeRuleImplementation } from "./implementation.ts"
import { isRef, resolveRef } from "./resolve.ts"
import { dataOf, siteRule, type Site, type SiteState } from "./sites.ts"
import { REDOCLY_DOCS } from "./values.ts"

type Keyword = "allOf" | "anyOf" | "oneOf"

interface Composition {
  readonly site: Site
  readonly context: NativeRuleContext
  readonly keyword: Keyword
  readonly members: readonly unknown[]
  readonly root: unknown
}

const resolved = (root: unknown, member: unknown): JsonObject | undefined => {
  const value = isRef(member) ? resolveRef(root, member).value : member
  return isPlainObject(value) ? value : undefined
}

const single = ({ site, keyword, members }: Composition): void => {
  const suggestion = members.length === 1 ? " Use the schema directly instead." : ""
  site.report([keyword], `\`${keyword}\` should have at least two schemas.${suggestion}`, { onKey: true })
}

const empty = ({ site, keyword, members }: Composition): void =>
  members.forEach((member, index) => {
    if (isPlainObject(member) && Object.keys(member).length === 0)
      site.report([keyword, index], `Schema in \`${keyword}\` is empty, so it matches any value.`)
  })

const duplicates = ({ site, keyword, members }: Composition): void => {
  for (let index = 1; index < members.length; index++) {
    const first = members.findIndex((other) => equal(other, members[index]))
    if (first < index)
      site.report([keyword, index], `Schema in \`${keyword}\` duplicates the schema at position ${first + 1}.`)
  }
}

const inline = ({ site, keyword, members }: Composition): void =>
  members.forEach((member, index) => {
    if (isRef(member) || (isPlainObject(member) && "$id" in member)) return
    site.report(
      [keyword, index],
      `Schema in \`${keyword}\` is inline, so the \`discriminator\` cannot select it. Use a \`$ref\` to a named schema.`,
    )
  })

/** A member as the message names it: its `$ref` as written, its title, or its position. */
const describe = (composition: Composition, index: number): string => {
  const member = composition.members[index]
  const written = composition.context.writtenRef?.([...composition.site.path, composition.keyword, index])
  if (isRef(member)) return `\`${written?.ref ?? String(member["$ref"])}\``
  const title = getProp(member, "title")
  return typeof title === "string" && title !== "" ? `\`${title}\`` : `schema at position ${index + 1}`
}

const ambiguous = (composition: Composition, overlap: Overlap): void => {
  const { site, members, root } = composition
  const schemas = members.map((member) => resolved(root, member))
  for (let left = 0; left < schemas.length - 1; left++) {
    for (let right = left + 1; right < schemas.length; right++) {
      const a = schemas[left]
      const b = schemas[right]
      if (a === undefined || b === undefined || equal(members[left], members[right])) continue
      const reason = overlapReason(a, b, overlap)
      if (reason !== null)
        site.report(
          ["oneOf"],
          `Schemas in \`oneOf\` must be mutually exclusive. Found overlapping schemas: ${describe(composition, left)} and ${describe(composition, right)}. ${reason}`,
          { onKey: true },
        )
    }
  }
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
    site.report(
      ["oneOf"],
      "The schema and a schema in `oneOf` both accept `null`, so nothing decides which one applies to a null value.",
      { onKey: true },
    )
  ambiguous(composition, {
    root: composition.root,
    discriminator: discriminated ? discriminator : undefined,
    reportGap: site.version !== "oas3_2",
  })
}

const check = (site: Site, context: NativeRuleContext): void => {
  const root = dataOf(context)
  for (const keyword of ["allOf", "anyOf", "oneOf"] as const) {
    const members = site.value[keyword]
    if (!Array.isArray(members)) continue
    const composition: Composition = { site, context, keyword, members, root }
    if (keyword === "allOf") checkAllOf(composition)
    else checkAlternatives(composition)
  }
}

export const noIllogicalCompositionKeywords: NativeRuleImplementation = {
  ...PLAIN,
  families: ["openapi"],
  create: (request): NativeRule<SiteState> => {
    noOptions("no-illogical-composition-keywords", request.options)
    return siteRule({
      name: "no-illogical-composition-keywords",
      kinds: ["oas:Schema"],
      families: ["openapi"],
      documentationUrl: `${REDOCLY_DOCS}/oas/no-illogical-composition-keywords`,
      xWebhooks: hasVendorFacet(request, "x-webhooks"),
      check,
    })
  },
}
