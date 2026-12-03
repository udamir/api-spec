/**
 * `aspec fix (--plan | --write) [--only <sel,...>]` (AD §11.4): runs `check`, then the fix planner. `--plan` is
 * read-only: the report lists every planned fix (tree edits, the change group it appends to the migration, the SHA-256
 * of the file it was computed against, candidate choices for manual findings) in `data.fixes`, attaches the patches to
 * the findings' remediation and lists the files a write would touch as the plan. `--write` needs migration capture and
 * re-apply, which this build does not have: it is refused with IN-006 `not-available` before anything is read.
 */
import type { Command } from 'commander';
import { planFixes, withRemediation, type FixPlan, type PlannedFix, type TreeEdit } from '../../lint/index.ts';
import type { Finding, PlannedOperation } from '../../report/index.ts';
import { AspecError, optional, sortCodePoint, type Json } from '../../util/index.ts';
import type { CliContext, CommandEnv, CommandResult } from '../context.ts';
import {
  addCheckOptions,
  checkData,
  checkReport,
  collect,
  runCheckCommand,
  selectRules,
  type CheckFlags,
} from './check.ts';

export interface FixFlags extends CheckFlags {
  readonly plan?: boolean;
  readonly write?: boolean;
  readonly only?: readonly string[];
}

function mode(flags: FixFlags): 'plan' {
  if (flags.plan === true && flags.write === true)
    throw new AspecError('config', { rule: 'IN-006', template: 'conflicting-options', actual: ['--plan', '--write'] });
  if (flags.write === true)
    throw new AspecError('config', { rule: 'IN-006', template: 'not-available', actual: '--write' });
  if (flags.plan !== true)
    throw new AspecError('config', {
      rule: 'IN-006',
      template: 'invalid-option',
      actual: 'fix needs --plan or --write',
    });
  return 'plan';
}

function editJson(edit: TreeEdit): Json {
  return {
    file: edit.file,
    pointer: edit.pointer,
    op: edit.op,
    ...optional('value', edit.value),
    ...optional('to', edit.to),
  };
}

function fixJson(fix: PlannedFix): Json {
  const choices = fix.choices?.map((choice) => ({
    label: choice.label,
    edits: choice.edits.map(editJson),
    ...optional('changes', choice.changes),
  }));
  return {
    finding: fix.finding,
    rule: fix.rule,
    fixability: fix.fixability,
    kind: fix.kind,
    ...optional('file', fix.file),
    ...optional('sha256', fix.sha256),
    edits: fix.edits.map(editJson),
    ...optional('changes', fix.changes),
    ...optional('choices', choices),
    ...optional('command', fix.command),
  };
}

interface FileOperation {
  action: PlannedOperation['action'];
  to?: string;
  before?: string;
  readonly resolves: Set<string>;
}

/** One planned operation per file the edit fixes touch, with the findings each resolves. */
function planOperations(plan: FixPlan): PlannedOperation[] {
  const byFile = new Map<string, FileOperation>();
  for (const fix of plan.fixes.filter((item) => item.kind === 'edit')) {
    for (const edit of fix.edits) {
      const entry = byFile.get(edit.file) ?? {
        action: 'update',
        resolves: new Set(),
        ...optional('before', fix.sha256),
      };
      if (edit.to !== undefined) Object.assign(entry, { action: 'rename', to: edit.to });
      entry.resolves.add(fix.finding);
      byFile.set(edit.file, entry);
    }
  }
  return sortCodePoint(byFile.entries(), ([path]) => path).map(([path, entry], index) => ({
    id: `fix-${index + 1}`,
    path,
    action: entry.action,
    ...optional('to', entry.to),
    ...optional('before', entry.before),
    resolves: sortCodePoint(entry.resolves),
  }));
}

/** The `fix` command body. */
export async function fixCommand(env: CommandEnv, flags: FixFlags): Promise<CommandResult> {
  mode(flags);
  const only = selectRules(env.rules, flags.only);
  const run = await runCheckCommand(env, flags);
  const tree = run.tree;
  const plan: FixPlan =
    tree === undefined ? { fixes: [], skipped: [] } : planFixes(tree, run.findings, only === undefined ? {} : { only });
  const byFinding = new Map(plan.fixes.map((fix) => [fix.finding, fix]));
  const findings: Finding[] = run.findings.map((finding) => withRemediation(finding, byFinding.get(finding.id)));
  const data = { ...checkData(run), fixes: plan.fixes.map(fixJson), skipped: [...plan.skipped] };
  const report = checkReport(env, { ...run, findings }, { command: 'fix', flags, data });
  return { report: { ...report, plan: planOperations(plan) } };
}

export function register(program: Command, ctx: CliContext): void {
  const command = addCheckOptions(
    program
      .command('fix')
      .description('plan the fixes of fixable findings as migration changes (--plan); --write needs migration capture')
      .option('--plan', 'print the fixes and the changes they would append (read-only)')
      .option('--write', 'append the fixes to the migration and re-apply (not available yet)')
      .option('--only <sel,...>', 'fix only these rules; includes their conditional fixes', collect),
  );
  command.action((flags: FixFlags) => {
    ctx.action('fix', (env) => fixCommand(env, flags));
  });
}
