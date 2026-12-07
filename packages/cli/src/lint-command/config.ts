// `fast-lint config print`: the configuration files with their precedence, each catalog rule's winning setting with the
// files that set it and how the merge chose (design 14 §14.5 step 7, D-55), custom rules, and notes; text or `--json`.

import { relative } from 'node:path';
import type { ConfigReport, ReportRule, ReportSetting } from '@api-spec/lint/internal';

const DECISIONS: Readonly<Record<ReportRule['decision'], string>> = {
  single: '',
  same: 'same setting in every file',
  explicit: 'an explicit setting wins over presets',
  precedence: 'the file with the higher precedence wins',
  native: 'set differently by several files: the native rule runs once, at the stricter severity',
};

/** Files shown relative to the working directory. */
type Shown = (file: string) => string;

const shownFrom =
  (cwd: string): Shown =>
  (file) =>
    file
      .split(' + ')
      .map((part) => (/^https?:/i.test(part) ? part : relative(cwd, part) || part))
      .join(' + ');

const settingText = (setting: ReportSetting): string => {
  const options = Object.keys(setting.options).length === 0 ? '' : ` ${JSON.stringify(setting.options)}`;
  return `${setting.enabled ? setting.severity : 'off'} as ${setting.id} [${setting.profile}]${options}`;
};

const ruleLines = (rule: ReportRule, shown: Shown): string[] => {
  const facet = rule.facet === null ? '' : ` (${rule.facet})`;
  const from = `${shown(rule.winner.layer)} (${rule.winner.strength})`;
  const head = `${rule.rule}${facet} ${rule.versions.join(', ')}: ${settingText(rule.winner)} from ${from}`;
  if (rule.decision === 'single') return [head];
  const others = rule.settings.map((item) => `    ${shown(item.layer)}: ${settingText(item)} (${item.strength})`);
  return [head, `  ${DECISIONS[rule.decision]}:`, ...others];
};

const layersLine = (report: ConfigReport, shown: Shown): string => {
  const files = report.layers.map((layer) => `${shown(layer.file)} (${layer.dialect})`).join(', ');
  return report.ordered
    ? `Configuration (highest precedence first): ${files}`
    : `Configuration (vendor files without an order): ${files}`;
};

/** The report as text, files relative to `cwd`. */
export const configText = (report: ConfigReport, cwd: string): string => {
  const shown = shownFrom(cwd);
  const lines = [layersLine(report, shown), '', ...report.rules.flatMap((rule) => ruleLines(rule, shown))];
  if (report.custom.length > 0)
    lines.push('', `Custom rules: ${report.custom.map((rule) => `${rule.name} (${shown(rule.layer)})`).join(', ')}`);
  for (const note of report.notes) lines.push(`Note: ${note}`);
  return `${lines.join('\n')}\n`;
};

/** The report as JSON. */
export const configJson = (report: ConfigReport): string => `${JSON.stringify(report, null, 2)}\n`;
