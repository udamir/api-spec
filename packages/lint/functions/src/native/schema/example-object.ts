// `no-example-value-and-externalValue`: an Example Object has `value` or `externalValue`, not both (Redocly's rule of
// the same name, Redocly CLI 2.87.0, MIT). Natively the members count when present (Redocly tests truthiness);
// `requireOne: true` (Spectral's `oas3-examples-value-or-externalValue` pins it) also reports an example with neither.

import type { NativeRule } from "@aspec/lint-core"
import { booleanOptions, type NativeRuleImplementation, PLAIN } from "./implementation.ts"
import type { Checked, SiteState } from "./sites.ts"
import { portedSiteRule } from "./tree-sites.ts"
import { REDOCLY_DOCS, truthy } from "./values.ts"

const NAME = "no-example-value-and-externalValue"

const check = (vendor: boolean, requireOne: boolean) => {
  const has = vendor
    ? (site: Checked, key: string) => truthy(site.value[key])
    : (site: Checked, key: string) => key in site.value
  return (site: Checked): void => {
    const value = has(site, "value")
    const external = has(site, "externalValue")
    if (value && external)
      site.report(
        ["value"],
        vendor
          ? "Example object can have either `value` or `externalValue` fields."
          : 'Example has both "value" and "externalValue"',
        { onKey: true },
      )
    else if (requireOne && !value && !external) site.report([], 'Example has neither "value" nor "externalValue"')
  }
}

export const noExampleValueAndExternalValue: NativeRuleImplementation = {
  ...PLAIN,
  defaults: { requireOne: false },
  pins: { spectral: { requireOne: true } },
  families: ["openapi"],
  create: (request): NativeRule<SiteState> => {
    const { requireOne } = booleanOptions(NAME, request.options, { requireOne: false })
    return portedSiteRule({
      name: NAME,
      kinds: ["oas:Example"],
      families: ["openapi"],
      documentationUrl: `${REDOCLY_DOCS}/oas/no-example-value-and-externalValue`,
      options: { requireOne },
      xWebhooks: false,
      check: check(request.profile === "redocly", requireOne),
    })
  },
}
