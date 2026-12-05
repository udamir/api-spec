// The index of the generated rule documentation (`docs/rules/README.md`): the presets, every documented rule by
// category with its formats, native default and `aspec:recommended` membership, the match classes the pages use,
// and the catalog rules without a page (vacuum-only candidates after 1.0, the `aip` pack).

import { versionsText } from "../../cli/src/explain.ts"
import type { Catalog, RuleDescription } from "../../rulesets/src/index.ts"

const link = (id: string): string => `[\`${id}\`](${encodeURI(`${id}.md`).replaceAll("$", "%24")})`

/** The severity a rule runs at by its canonical id: `aspec:all`'s (protobuf: `aspec:protoapi`'s), else warn. */
export const nativeDefault = (description: RuleDescription): string =>
  description.native?.severity ??
  description.presets.find((use) => use.preset === "aspec:all" || use.preset === "aspec:protoapi")?.severities[0]
    ?.severity ??
  "warn"

const nativeCell = (description: RuleDescription): string => {
  if (!description.versions.includes("proto")) return nativeDefault(description)
  const protoapi = description.presets.find((use) => use.preset === "aspec:protoapi")
  return protoapi === undefined ? "off without a `buf.yaml`" : `${nativeDefault(description)} (\`aspec:protoapi\`)`
}

const row = (description: RuleDescription): string =>
  `| ${link(description.id)} | ${description.summary.replaceAll("|", "\\|")} | ${versionsText(description.versions)} | ${nativeCell(description)} | ${description.native?.recommended === true ? "yes" : ""} |`

/** The documented rules grouped: by category for core rules, then each pack, then protobuf. */
const groups = (descriptions: readonly RuleDescription[]): [string, RuleDescription[]][] => {
  const byGroup = new Map<string, RuleDescription[]>()
  for (const description of descriptions) {
    const group =
      description.status === "pack"
        ? `Pack \`aspec:${String(description.pack)}\``
        : description.versions.includes("proto")
          ? "Protocol Buffers"
          : description.versions.includes("graphapi")
            ? "GraphQL"
            : description.category
    byGroup.set(group, [...(byGroup.get(group) ?? []), description])
  }
  return [...byGroup]
}

const counts = (descriptions: readonly RuleDescription[]): string => {
  const recommended = descriptions.filter((item) => item.native?.recommended === true)
  const errors = recommended.filter((item) => item.native?.severity === "error").length
  const warnings = recommended.filter((item) => item.native?.severity === "warn").length
  const infos = recommended.length - errors - warnings
  return `${String(recommended.length)} rules: ${String(errors)} errors, ${String(warnings)} warnings, ${String(infos)} info`
}

/** The index page. */
export const indexPage = (generated: string, catalog: Catalog, descriptions: readonly RuleDescription[]): string => {
  const documented = new Set(descriptions.map((item) => item.id))
  const candidates = [...catalog.rules.values()].filter((rule) => rule.status === "candidate").length
  const aip = [...catalog.rules.values()].filter((rule) => !documented.has(rule.id) && rule.pack === "aip").length
  const lines = [
    generated,
    "",
    "# Rules",
    "",
    `aspec lint's built-in rules (formerly fast-lint's): one catalog built from Spectral's, Redocly's, vacuum's, parser-js's, the Spectral OWASP ruleset's, buf's and graphql-eslint's rules, each vendor's id an alias of the rule (${String(descriptions.length)} rules with a page).`,
    "",
    "## Presets",
    "",
    `- \`aspec:recommended\`, the default without a configuration file: ${counts(descriptions)}. Errors only for specification violations; style and best practices are warnings.`,
    "- `aspec:all`: every core rule at its native default.",
    "- `aspec:protoapi`: the protobuf rules as a module's `buf.yaml` selects them; without one, buf's v1 `DEFAULT` rules.",
    "- Vendor presets, faithful copies of each vendor's selection run with that vendor's profile: `spectral:oas`, `spectral:asyncapi`, `spectral:arazzo`, `redocly:minimal`, `redocly:recommended`, `redocly:recommended-strict`, `redocly:all`, `redocly:spec` (as `extends` names of a `redocly.yaml`), `vacuum:oas`, `vacuum:asyncapi`, `vacuum:arazzo`, `vacuum:owasp`, `vacuum:all` (in a vacuum ruleset).",
    "",
    "Each page lists the rule's ids per vendor, its severity in every preset, its options, a failing and a passing example taken from the vendor test suites (with the native rule's results) and how the vendor profiles differ. `aspec lint explain <rule-id>` prints the same for a canonical or vendor id, with the setting your configuration gives it.",
    "",
    'Match classes in the "Known as" tables: `reference` (the implementation the native rule was checked against), `same` (the same predicate), `partial` (the vendor rule checks part of it, or more), `name` (the same name, a different check where noted), `new` (a vendor rule productized as a catalog rule); a suffix such as `/no-oas2` names what the vendor\'s rule leaves out; `composite` (the vendor id covers several catalog rules).',
    "",
  ]
  for (const [group, items] of groups(descriptions))
    lines.push(
      `## ${group}`,
      "",
      "| Rule | Checks | Formats | Native default | Recommended |",
      "|---|---|---|---|---|",
      ...items.map(row),
      "",
    )
  lines.push(
    "## Not documented here",
    "",
    `${String(candidates)} vacuum-only candidate rules are in the catalog without an implementation (after 1.0), and the ${String(aip)} rules of the \`aip\` pack (api-linter) have no implementation yet.`,
    "",
  )
  return lines.join("\n")
}
