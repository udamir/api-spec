// Redocly's rules for its Respect runner's extensions of Arazzo (Redocly CLI 2.87.0 `rules/respect`,
// `utils/oauth2-value-options.ts`, MIT, see NOTICE): `no-criteria-xpath`, `no-x-security-both-scheme-and-scheme-name`,
// `no-x-security-scheme-name-without-openapi`, `x-security-scheme-name-reference` and
// `x-security-scheme-required-values`. Off in every Redocly preset and not in `aspec:recommended`.

import { isPlainObject, type JsonPath } from "../../../core/index.ts"
import { quote, quoteList } from "../messages.ts"
import { arazzoRule, itemsOf, member, say, text, type Out, type Visit } from "./support.ts"

export const noCriteriaXpath = arazzoRule({
  name: "no-criteria-xpath",
  docs: "respect/no-criteria-xpath",
  run: ({ redocly, report }) => ({
    visitors: {
      CriterionObject: ({ node, path }) => {
        const type = member(node, "type")
        if (!type) return
        if (type === "xpath" || member(type, "type") === "xpath")
          report({
            message: say(
              redocly,
              "The `xpath` type criteria is not supported by Respect.",
              'Criterion type "xpath" is not supported',
            ),
            path: [...path, "type"],
          })
      },
    },
  }),
})

/** The `x-security` items of a workflow or step that are objects, with their places. */
const securityOf = (visit: Visit): { item: Readonly<Record<string, unknown>>; path: JsonPath }[] => {
  const list = itemsOf(member(visit.node, "x-security"))
  return list.flatMap((item) =>
    isPlainObject(item) ? [{ item, path: [...visit.path, "x-security", list.indexOf(item)] }] : [],
  )
}

export const noXSecurityBothSchemeAndSchemeName = arazzoRule({
  name: "no-x-security-both-scheme-and-scheme-name",
  docs: "respect/no-x-security-both-scheme-and-scheme-name",
  run: ({ redocly, report }) => {
    const check = (visit: Visit): void => {
      for (const { item, path } of securityOf(visit))
        if (
          Boolean(item["scheme"]) &&
          Boolean(item["schemeName"]) &&
          Object.hasOwn(item, "scheme") &&
          Object.hasOwn(item, "schemeName")
        )
          report({
            message: say(
              redocly,
              "`x-security` item must not contain both `scheme` and `schemeName`.",
              'Security item has both "scheme" and "schemeName"',
            ),
            path,
          })
    }
    return { visitors: { Workflow: check, Step: check } }
  },
})

export const noXSecuritySchemeNameWithoutOpenapi = arazzoRule({
  name: "no-x-security-scheme-name-without-openapi",
  docs: "respect/no-x-security-scheme-name-without-openapi",
  run: ({ redocly, report }) => ({
    visitors: {
      Step: (visit) => {
        if (!member(visit.node, "x-operation")) return
        for (const { item, path } of securityOf(visit))
          if ("schemeName" in item)
            report({
              message: say(
                redocly,
                "The `schemeName` can be only used in Step with OpenAPI operation, please use `scheme` instead.",
                'Security item of a step with "x-operation" has "schemeName"; use "scheme"',
              ),
              path,
            })
      },
    },
  }),
})

export const xSecuritySchemeNameReference = arazzoRule({
  name: "x-security-scheme-name-reference",
  docs: "respect/x-security-scheme-name-reference",
  run: ({ redocly, report }) => {
    let sources = 0
    return {
      visitors: {
        SourceDescriptions: ({ node }) => (sources = itemsOf(node).length),
        Workflow: {
          leave: (visit) => {
            if (sources <= 1) return
            for (const { item, path } of securityOf(visit)) {
              if (!("schemeName" in item)) continue
              const name = item["schemeName"]
              if (typeof name === "string" && name.startsWith("$sourceDescriptions.")) continue
              report({
                message: say(
                  redocly,
                  "When multiple `sourceDescriptions` exist, `workflow.x-security.schemeName` must be a reference to a source description (e.g. `$sourceDescriptions.{name}.{schemeName}`)",
                  `Scheme name ${quote(name)} is not a "$sourceDescriptions.<name>.<schemeName>" reference`,
                ),
                path: [...path, "schemeName"],
              })
            }
          },
        },
      },
    }
  },
})

const REQUIRED_VALUES: Readonly<Record<string, readonly string[]>> = {
  apiKey: ["apiKey"],
  basic: ["username", "password"],
  digest: ["username", "password"],
  bearer: ["token"],
  openIdConnect: ["accessToken"],
  mutualTLS: [],
}

interface ValueOption {
  readonly flow?: string
  readonly values: readonly string[]
}

/** The value sets an OAuth2 scheme accepts: the token, or the credentials of a password or client credentials flow. */
const oauth2Options = (scheme: unknown): ValueOption[] => {
  const flows = member(scheme, "flows")
  return [
    { values: ["accessToken"] },
    ...(member(flows, "password") ? [{ flow: "password", values: ["username", "password"] }] : []),
    ...(member(flows, "clientCredentials")
      ? [{ flow: "clientCredentials", values: ["clientId", "clientSecret"] }]
      : []),
  ]
}

const describe = (options: readonly ValueOption[], redocly: boolean): string =>
  options
    .map(({ flow, values }) =>
      redocly
        ? values.map((value) => `\`${value}\``).join(" and ") + (flow === undefined ? "" : ` for the ${flow} flow`)
        : quoteList(values, "and") + (flow === undefined ? "" : ` (${flow} flow)`),
    )
    .join(redocly ? ", or " : " or ")

const hasValue = (values: unknown, name: string): boolean => isPlainObject(values) && name in values

/** An OAuth2 scheme: its values hold one of the accepted sets. */
const checkOauth2 = (scheme: unknown, values: unknown, path: JsonPath, { redocly, report }: Out): void => {
  const options = oauth2Options(scheme)
  if (options.some((option) => option.values.every((value) => hasValue(values, value)))) return
  report({
    message: say(
      redocly,
      `The \`values\` of an oauth2 security scheme must have ${describe(options, true)}.`,
      `Security values of an "oauth2" scheme have no ${describe(options, false)}`,
    ),
    path,
  })
}

/** The authentication type of a scheme: an HTTP scheme's `scheme`, else its `type`. */
const authTypeOf = (scheme: unknown): { written: unknown; normalized: string } => {
  const http = member(scheme, "type") === "http"
  const written = http ? member(scheme, "scheme") : member(scheme, "type")
  return { written, normalized: http && typeof written === "string" ? written.toLowerCase() : text(written) }
}

const checkSecurity = (item: Readonly<Record<string, unknown>>, path: JsonPath, out: Out): void => {
  const { redocly, report } = out
  const { scheme, values } = item
  if (member(scheme, "type") === "oauth2") {
    checkOauth2(scheme, values, path, out)
    return
  }
  const { written, normalized } = authTypeOf(scheme)
  if (written === "mutualTLS") return
  const required = Object.hasOwn(REQUIRED_VALUES, normalized) ? REQUIRED_VALUES[normalized] : undefined
  if (required === undefined) {
    report({
      message: say(
        redocly,
        `The \`${text(written)}\` authentication security schema is not supported.`,
        `Security scheme type ${quote(written)} is not supported`,
      ),
      path,
    })
    return
  }
  for (const value of required)
    if (!hasValue(values, value))
      report({
        message: say(
          redocly,
          `The \`${value}\` is required when using the ${text(written)} authentication security schema.`,
          `Security values have no ${quote(value)} for the ${quote(written)} scheme`,
        ),
        path,
      })
}

export const xSecuritySchemeRequiredValues = arazzoRule({
  name: "x-security-scheme-required-values",
  docs: "respect/x-security-scheme-required-values",
  run: ({ redocly, report }) => {
    const check = (visit: Visit): void => {
      for (const { item, path } of securityOf(visit))
        if (!("schemeName" in item)) checkSecurity(item, path, { redocly, report })
    }
    return { visitors: { Step: check, Workflow: check } }
  },
})
