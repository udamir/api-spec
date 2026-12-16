// `aspec lint config print`: the configuration file and the files it read, each catalog rule it runs with its severity,
// options and the entries that set it, the rules it defines and the tool configurations it runs; text or `--json`.

import { relative } from 'node:path';
import type { ConfigReport, ReportRule, ReportSetting } from '@api-spec/lint/internal';

/** Files shown relative to the working directory. */
type Shown = (file: string) => string;

const shownFrom =
  (cwd: string): Shown =>
  (file) =>
    /^https?:/i.test(file) ? file : relative(cwd, file) || file;

const optionsText = (options: Readonly<Record<string, unknown>> | null): string =>
  options === null || Object.keys(options).length === 0 ? '' : ` ${JSON.stringify(options)}`;

const settingLine = (setting: ReportSetting, shown: Shown): string =>
  `  ${shown(setting.file)}#${setting.pointer}: ${setting.severity}${optionsText(setting.options)}${setting.scoped ? ' (scoped)' : ''}`;

const ruleLines = (rule: ReportRule, shown: Shown): string[] => [
  `${rule.rule}: ${rule.severity}${optionsText(rule.options)}`,
  ...rule.settings.map((setting) => settingLine(setting, shown)),
];

/** The report as text, files relative to `cwd`. */
export const configText = (report: ConfigReport, cwd: string): string => {
  const shown = shownFrom(cwd);
  const file = report.file === null ? 'none' : shown(report.file);
  const lines = [`Configuration: ${file} (files read: ${report.files.map(shown).join(', ')})`, ''];
  lines.push(...report.rules.flatMap((rule) => ruleLines(rule, shown)));
  if (report.custom.length > 0)
    lines.push('', `Custom rules: ${report.custom.map((rule) => `${rule.name} (${shown(rule.file)})`).join(', ')}`);
  if (report.tools.length > 0) lines.push('', `Tool configurations: ${report.tools.map(shown).join(', ')}`);
  return `${lines.join('\n')}\n`;
};

/** The report as JSON. */
export const configJson = (report: ConfigReport): string => `${JSON.stringify(report, null, 2)}\n`;
