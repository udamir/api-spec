// `typed-enum` and `duplicated-entry-in-enum`: Redocly's `no-enum-type-mismatch` and `no-duplicated-enum-values`
// (Redocly CLI 2.87.0, MIT) over every Schema node. Native behaviour is Redocly's (chapter 15: `const` checked,
// `checkConst: true`); the Redocly profile adds its `x-webhooks` vendor facet.

import { isPlainObject, type NativeRule } from "@aspec/lint-core"
import { equal } from "@aspec/jv"
import { booleanOptions, hasVendorFacet, noOptions, type NativeRuleImplementation, PLAIN } from "./implementation.ts"
import type { Checked, SiteState } from "./sites.ts"
import { portedSiteRule } from "./tree-sites.ts"
import { matchesType, oasTypeOf, REDOCLY_DOCS, templateText, truthy } from "./values.ts"
import { notUnique, quote, quoteList } from "../messages.ts"

const SCHEMAS = ["oas:Schema", "asyncapi:Schema"] as const
const FAMILIES = ["openapi", "asyncapi"] as const

/** Redocly's message of an enum value of another type. */
const redoclyEnumMessage = (value: unknown, type: unknown): string =>
  Array.isArray(type)
    ? `Enum value \`${templateText(value)}\` must be of allowed types: \`${templateText(type)}\`.`
    : `All values of \`enum\` field must be of the same type as the \`type\` field: expected "${templateText(type)}" but received "${oasTypeOf(value)}".`

/** Redocly's message of a `const` value of another type. */
const redoclyConstMessage = (value: unknown, types: readonly unknown[]): string =>
  `The \`const\` value must be of the same type as the \`type\` field: expected "${types.map(templateText).join('" or "')}" but received "${oasTypeOf(value)}".`

/** fast-lint's message of an enum or `const` value of another type (`docs/rule-messages.md`). */
const nativeTypeMessage = (subject: string, value: unknown, types: readonly unknown[]): string =>
  `${subject} ${quote(value)} is not of type ${quoteList(types)}`

const checkEnumTypes = (site: Checked, checkConst: boolean, redocly: boolean): void => {
  const schema = site.value
  const type = schema["type"]
  if (!truthy(type)) return
  const types: readonly unknown[] = Array.isArray(type) ? type : [type]
  const nullable = truthy(schema["nullable"])
  const matches = (value: unknown): boolean => types.some((item) => matchesType(value, item, nullable))
  const values = schema["enum"]
  if (Array.isArray(values))
    values.forEach((value: unknown, index) => {
      if (matches(value)) return
      site.report(
        ["enum", index],
        redocly ? redoclyEnumMessage(value, type) : nativeTypeMessage("Enum value", value, types),
      )
    })
  if (checkConst && "const" in schema && !matches(schema["const"]))
    site.report(
      ["const"],
      redocly
        ? redoclyConstMessage(schema["const"], types)
        : nativeTypeMessage('"const" value', schema["const"], types),
    )
}

export const typedEnum: NativeRuleImplementation = {
  ...PLAIN,
  defaults: { checkConst: true },
  pins: { spectral: { checkConst: false }, redocly: { checkConst: true } },
  families: FAMILIES,
  create: (request): NativeRule<SiteState> => {
    const { checkConst } = booleanOptions("typed-enum", request.options, { checkConst: true })
    return portedSiteRule({
      name: "typed-enum",
      kinds: SCHEMAS,
      families: FAMILIES,
      documentationUrl: `${REDOCLY_DOCS}/common/no-enum-type-mismatch`,
      options: { checkConst },
      xWebhooks: hasVendorFacet(request, "x-webhooks"),
      check: (site) => checkEnumTypes(site, checkConst, request.profile === "redocly"),
    })
  },
}

const structured = (value: unknown): boolean => isPlainObject(value) || Array.isArray(value)

/** Redocly's message prints a structured value as JSON and anything else as a template literal does. */
const printed = (value: unknown): string => (structured(value) ? JSON.stringify(value) : templateText(value))

const checkDuplicates = (site: Checked, redocly: boolean): void => {
  const values = site.value["enum"]
  if (!Array.isArray(values)) return
  const primitives = new Set<unknown>()
  const structures: unknown[] = []
  values.forEach((value: unknown, index) => {
    const isStructured = structured(value)
    const duplicated = isStructured ? structures.some((seen) => equal(seen, value)) : primitives.has(value)
    if (duplicated)
      site.report(
        ["enum", index],
        redocly ? `Duplicated enum value found: '${printed(value)}'.` : notUnique("Enum value", value),
      )
    if (isStructured) structures.push(value)
    else primitives.add(value)
  })
}

export const duplicatedEntryInEnum: NativeRuleImplementation = {
  ...PLAIN,
  families: FAMILIES,
  create: (request): NativeRule<SiteState> => {
    noOptions("duplicated-entry-in-enum", request.options)
    return portedSiteRule({
      name: "duplicated-entry-in-enum",
      kinds: SCHEMAS,
      families: FAMILIES,
      documentationUrl: `${REDOCLY_DOCS}/common/no-duplicated-enum-values`,
      xWebhooks: hasVendorFacet(request, "x-webhooks"),
      check: (site) => checkDuplicates(site, request.profile === "redocly"),
    })
  },
}
