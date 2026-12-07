// `fast-lint explain <rule-id> [--ruleset <file>] [--json]` (design 14 §14.7, roadmap C10): a rule's metadata, the
// vendors it comes from, the presets that enable it, its native options, and how the configuration of the working
// directory (or `--ruleset`, else the default `aspec:recommended`) sets it, file by file.

import { relative } from "node:path"
import {
  explain,
  type Explanation,
  type ReportRule,
  type ReportSetting,
  type RuleExplanation,
} from "@api-spec/lint-library"
import { parseArgs } from "./args.ts"
import { fail } from "./failure.ts"
import type { CliIO } from "./io.ts"
import { CONFIG_OPTIONS, GLOBAL_OPTIONS } from "./options.ts"

export interface ExplainCommand {
  readonly kind: "explain"
  readonly id: string
  readonly ruleset: string | undefined
  readonly json: boolean
}

/** The parsed `explain` arguments, or the usage error. */
export const explainArguments = (argv: readonly string[]): ExplainCommand | { readonly message: string } => {
  const args = parseArgs(argv, [...GLOBAL_OPTIONS, ...CONFIG_OPTIONS])
  if (args.unknown.length > 0) return { message: `Unknown arguments: ${args.unknown.join(", ")}` }
  const [, id, ...rest] = args.positionals
  if (id === undefined) return { message: "Missing rule id" }
  if (rest.length > 0) return { message: `Unknown arguments: ${rest.join(", ")}` }
  const ruleset = args.values.get("ruleset")
  return {
    kind: "explain",
    id,
    ruleset: typeof ruleset === "string" ? ruleset : undefined,
    json: args.values.get("json") === true,
  }
}

const json = (value: unknown): string => JSON.stringify(value)

const FAMILIES: readonly (readonly [string, readonly (readonly [string, string])[]])[] = [
  [
    "OpenAPI",
    [
      ["oas2", "2.0"],
      ["oas3_0", "3.0"],
      ["oas3_1", "3.1"],
      ["oas3_2", "3.2"],
    ],
  ],
  [
    "AsyncAPI",
    [
      ["async2", "2.x"],
      ["async3", "3.x"],
    ],
  ],
  ["Arazzo", [["arazzo1", "1.0 and 1.1"]]],
  ["Protocol Buffers", [["proto", ""]]],
  ["GraphQL", [["graphapi", "schemas"]]],
]

/** Catalog versions as words (`OpenAPI 3.0, 3.1; AsyncAPI 3.x`), as the rule documentation writes them. */
export const versionsText = (versions: readonly string[]): string =>
  FAMILIES.flatMap(([family, members]) => {
    const named = members.filter(([version]) => versions.includes(version)).map(([, title]) => title)
    return named.length === 0 ? [] : [[family, named.join(", ")].filter((part) => part !== "").join(" ")]
  }).join("; ")

const settingText = (setting: ReportSetting): string => {
  const options = Object.keys(setting.options).length === 0 ? "" : ` ${json(setting.options)}`
  return `${setting.enabled ? setting.severity : "off"} as ${setting.id} [${setting.profile}]${options}`
}

const settingLines = (item: ReportRule, shown: (file: string) => string): string[] => {
  const facet = item.facet === null ? "" : `, facet ${item.facet}`
  const head = `  ${settingText(item.winner)} (${versionsText(item.versions)}${facet}) from ${shown(item.winner.layer)} (${item.winner.strength})`
  if (item.decision === "single") return [head]
  return [
    head,
    ...item.settings.map((setting) => `    ${shown(setting.layer)}: ${settingText(setting)} (${setting.strength})`),
  ]
}

const configurationLines = (rule: RuleExplanation, shown: (file: string) => string): string[] => {
  const { kind, sources, settings } = rule.configuration
  const head =
    kind === "default"
      ? `Configuration: none, the default ${sources.join(", ")}`
      : `Configuration: ${sources.map(shown).join(", ")}`
  return [head, ...(settings.length === 0 ? ["  not set: off"] : settings.flatMap((item) => settingLines(item, shown)))]
}

const metadataLines = (rule: RuleExplanation): string[] => {
  const native = rule.native
  return [
    `${rule.id}: ${rule.summary}`,
    `Category: ${rule.category}; ${rule.status === "pack" ? `pack ${String(rule.pack)}` : rule.status}`,
    `Formats: ${versionsText(rule.versions)}`,
    ...(native === null
      ? []
      : [
          `Native: ${native.severity}, behaviour of ${native.behaviour}${native.recommended ? ", in aspec:recommended" : ""}`,
        ]),
    ...(rule.writtenAs.length === 0 ? [] : [`Written as the id of: ${rule.writtenAs.join(", ")}`]),
  ]
}

const originLines = (rule: RuleExplanation): string[] => [
  "Known as:",
  ...rule.origins.map((origin) => {
    const facets = origin.facets === null ? "" : `, facets ${origin.facets.join(", ")}`
    return `  ${origin.vendor} ${origin.id} (${versionsText(origin.versions)}; ${origin.match}${origin.composite ? ", composite" : ""}${facets})`
  }),
]

const optionLines = (rule: RuleExplanation): string[] => {
  if (rule.nativeOptions.length === 0 && rule.options === null) return []
  return [
    "Options:",
    ...rule.nativeOptions.map((option) => `  ${option.name}: ${option.expected}, default ${json(option.default)}`),
    ...(rule.options === null ? [] : [`  (${rule.options})`]),
  ]
}

const presetLines = (rule: RuleExplanation): string[] =>
  rule.presets.length === 0
    ? ["Presets: none"]
    : [
        "Presets:",
        ...rule.presets.map(
          (use) =>
            `  ${use.preset}: ${use.severities.map((item) => `${item.severity} (${versionsText(item.versions)})`).join(", ")}`,
        ),
      ]

const ruleText = (rule: RuleExplanation, shown: (file: string) => string): string[] => [
  ...metadataLines(rule),
  ...originLines(rule),
  ...optionLines(rule),
  ...presetLines(rule),
  ...(rule.pins === null ? [] : [`Vendor profiles: ${rule.pins}`]),
  ...configurationLines(rule, shown),
  `Documentation: ${rule.documentation}`,
]

/** The explanation as text, files relative to `cwd`. */
export const explanationText = (explanation: Explanation, cwd: string): string => {
  const shown = (file: string): string => (/^(?:https?:|[a-z-]+:[a-z])/i.test(file) ? file : relative(cwd, file))
  const blocks = explanation.rules.map((rule) => ruleText(rule, shown).join("\n"))
  for (const custom of explanation.custom)
    blocks.push(`${custom.name}: a rule of the configuration, defined in ${shown(custom.layer)}`)
  return `${blocks.join("\n\n")}\n`
}

/** Runs `explain`: exit status 0, or 2 for an unknown rule or a configuration that does not load. */
export const runExplain = async (command: ExplainCommand, io: CliIO): Promise<number> => {
  try {
    const explanation = await explain(command.id, {
      cwd: io.cwd,
      ...(command.ruleset === undefined ? {} : { ruleset: command.ruleset }),
    })
    await io.stdout(command.json ? `${JSON.stringify(explanation, null, 2)}\n` : explanationText(explanation, io.cwd))
    return 0
  } catch (error) {
    return fail(error, false, io)
  }
}
