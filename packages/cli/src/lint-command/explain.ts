// `aspec lint explain <rule-id> [--ruleset <file>] [--json]`: a native rule's metadata, its options, the presets that
// run it, and how the configuration of the working directory (or `--ruleset`, else the default `aspec:recommended`)
// sets it: its severity and options, and every entry of the configuration files that sets it.

import { relative } from 'node:path';
import { explain, type Explanation, type RuleExplanation, type RuleSetting } from '@api-spec/lint/internal';
import { parseArgs } from './args.ts';
import { fail } from './failure.ts';
import type { CliIO } from './io.ts';
import { CONFIG_OPTIONS, GLOBAL_OPTIONS } from './options.ts';

export interface ExplainCommand {
  readonly kind: 'explain';
  readonly id: string;
  readonly ruleset: string | undefined;
  readonly json: boolean;
}

/** The parsed `explain` arguments, or the usage error. */
export const explainArguments = (argv: readonly string[]): ExplainCommand | { readonly message: string } => {
  const args = parseArgs(argv, [...GLOBAL_OPTIONS, ...CONFIG_OPTIONS]);
  if (args.unknown.length > 0) return { message: `Unknown arguments: ${args.unknown.join(', ')}` };
  const [, id, ...rest] = args.positionals;
  if (id === undefined) return { message: 'Missing rule id' };
  if (rest.length > 0) return { message: `Unknown arguments: ${rest.join(', ')}` };
  const ruleset = args.values.get('ruleset');
  return {
    kind: 'explain',
    id,
    ruleset: typeof ruleset === 'string' ? ruleset : undefined,
    json: args.values.get('json') === true,
  };
};

const json = (value: unknown): string => JSON.stringify(value);

const settingLine = (setting: RuleSetting, shown: (file: string) => string): string => {
  const where = `  ${shown(setting.file)} ${setting.pointer || '/'}: `;
  const scoped = setting.scoped ? ' (some documents)' : '';
  if (setting.preset !== null) return `${where}extends ${setting.preset}${scoped}`;
  const options = setting.options === null ? '' : ` ${json(setting.options)}`;
  return `${where}${setting.severity ?? 'options'}${options}${scoped}`;
};

const configurationLines = (rule: RuleExplanation, shown: (file: string) => string): string[] => {
  const { kind, sources, severity, options, settings } = rule.configuration;
  const head =
    kind === 'default'
      ? `Configuration: none, the default ${sources.join(', ')}`
      : `Configuration: ${sources.map(kind === 'files' ? shown : String).join(', ')}`;
  const effective = Object.keys(options).length === 0 ? severity : `${severity} ${json(options)}`;
  return [head, `  runs as: ${effective}`, ...settings.map((setting) => settingLine(setting, shown))];
};

const metadataLines = (rule: RuleExplanation): string[] => [
  `${rule.id}: ${rule.summary}`,
  `Category: ${rule.category}${rule.pack === null ? '' : `; pack ${rule.pack}`}`,
  `API types: ${rule.families.join(', ')}`,
  `Versions: ${rule.versions.join(', ')}`,
  `Default severity: ${rule.severity}`,
];

const optionLines = (rule: RuleExplanation): string[] =>
  rule.options.length === 0
    ? []
    : [
        'Options:',
        ...rule.options.map((option) => {
          const values = option.values === null ? '' : ` (${option.values.join(', ')})`;
          return `  ${option.name}: ${option.type}, default ${json(option.default)}${values}: ${option.summary}`;
        }),
      ];

const ruleText = (rule: RuleExplanation, shown: (file: string) => string): string[] => [
  ...metadataLines(rule),
  ...optionLines(rule),
  `Presets: ${rule.presets.length === 0 ? 'none' : rule.presets.join(', ')}`,
  ...configurationLines(rule, shown),
  `Documentation: ${rule.documentation}`,
];

/** The explanation as text, files relative to `cwd`. */
export const explanationText = (explanation: Explanation, cwd: string): string => {
  const shown = (file: string): string => (/^(?:https?:|[a-z-]+:[a-z])/i.test(file) ? file : relative(cwd, file));
  const blocks = explanation.rules.map((rule) => ruleText(rule, shown).join('\n'));
  for (const custom of explanation.custom)
    blocks.push(`${custom.name}: a rule of the configuration, defined in ${shown(custom.layer)}`);
  return `${blocks.join('\n\n')}\n`;
};

/** Runs `explain`: exit status 0, or 2 for an unknown rule or a configuration that does not load. */
export const runExplain = async (command: ExplainCommand, io: CliIO): Promise<number> => {
  try {
    const explanation = await explain(command.id, {
      cwd: io.cwd,
      ...(command.ruleset === undefined ? {} : { ruleset: command.ruleset }),
    });
    await io.stdout(command.json ? `${JSON.stringify(explanation, null, 2)}\n` : explanationText(explanation, io.cwd));
    return 0;
  } catch (error) {
    return fail(error, false, io);
  }
};
