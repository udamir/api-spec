/**
 * `aspec fix (--plan | --write) [--only <sel,...>]` (AD §11.4): runs `check`, then the fix planner. `--plan` is
 * read-only: the report lists every planned fix (tree edits, the change group it appends to the migration, the SHA-256
 * of the file it was computed against, candidate choices for manual findings) in `data.fixes`, attaches the patches to
 * the findings' remediation and lists the files a write would touch as the plan. `--write` appends the edit fixes to the
 * open migration through capture (groups noted `fix <rule-id>`), re-applies it through the migration gate and reports
 * the check of the result.
 */
import type { Command } from 'commander';
import { planFixes, withRemediation, type FixPlan, type PlannedFix, type TreeEdit } from '../../lint/index.ts';
import { readManifest, type Manifest } from '../../layout/index.ts';
import {
  applyTreeEdits,
  computeExpected,
  openMigration,
  resolveTarget,
  runCapture,
  type ExpectedOk,
  type OpenMigration,
} from '../../migrate/index.ts';
import type { Finding, PlannedOperation } from '../../report/index.ts';
import { FsStore } from '../../store/index.ts';
import { AspecError, optional, sortCodePoint, type Json } from '../../util/index.ts';
import { resolveReferenceDate } from '../../vcs/index.ts';
import type { CliContext, CommandEnv, CommandResult } from '../context.ts';
import {
  CHECK_STAGES,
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

function mode(flags: FixFlags): 'plan' | 'write' {
  if (flags.plan === true && flags.write === true)
    throw new AspecError('config', { rule: 'IN-006', template: 'conflicting-options', actual: ['--plan', '--write'] });
  if (flags.write === true) return 'write';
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

/** Notes per file: `fix <rule-id>[, <rule-id>…]` for the rules whose edits touch it. */
function notesOf(fixes: readonly PlannedFix[]): (file: string) => string | undefined {
  const rules = new Map<string, Set<string>>();
  for (const fix of fixes)
    for (const edit of fix.edits) rules.set(edit.file, new Set([...(rules.get(edit.file) ?? []), fix.rule]));
  const notes = new Map([...rules].map(([file, ids]) => [file, `fix ${sortCodePoint(ids).join(', ')}`]));
  return (file) => notes.get(file);
}

/**
 * `fix --write` (AD §11.4 steps 3–5): the planned edits are applied to the expected tree in memory and captured into
 * the migration as groups noted `fix <rule-id>`; the migration is re-applied (the migration gate: no new blocking
 * finding) and the tree re-checked.
 */
interface FixWrite {
  readonly findings: readonly Finding[];
  readonly data: Json;
}

const NOTHING: FixWrite = { findings: [], data: { written: false, fixes: 0 } };

/** The open migration and its expected tree, or the findings that stop the write. */
async function fixTarget(
  env: CommandEnv,
): Promise<{ manifest: Manifest; open: OpenMigration; expected: ExpectedOk } | FixWrite> {
  const read = await readManifest(new FsStore(env.cwd));
  /* v8 ignore next -- the check that planned the fixes read the same manifest */
  if (read.manifest === undefined) return { ...NOTHING, findings: read.findings };
  const git = { cwd: env.cwd };
  const open = await openMigration({
    store: new FsStore(env.cwd),
    git,
    ...optional('target', await resolveTarget(git)),
  });
  if (!open.ok) return { ...NOTHING, findings: open.findings };
  const expected = await computeExpected({ git, migration: open.migration, file: open.file, manifest: read.manifest });
  if (!expected.ok) return { ...NOTHING, findings: expected.findings };
  return { manifest: read.manifest, open, expected };
}

async function writeFixes(env: CommandEnv, plan: FixPlan): Promise<FixWrite> {
  const edits = plan.fixes.filter((fix) => fix.kind === 'edit');
  if (edits.length === 0) return NOTHING;
  const target = await fixTarget(env);
  if ('findings' in target) return target;
  const { manifest, open, expected } = target;
  const working = applyTreeEdits(
    expected.files,
    edits.flatMap((fix) => fix.edits),
  );
  /* v8 ignore next -- the planner computed the edits on these files */
  if (working === undefined) return NOTHING;
  const git = { cwd: env.cwd };
  const date = await resolveReferenceDate({ git, clock: env.clock });
  const check = { manifest, stages: CHECK_STAGES, rules: env.rules, referenceDate: date.date };
  const outcome = await runCapture({
    root: env.cwd,
    git,
    manifest,
    open,
    working,
    noteOf: notesOf(edits),
    write: true,
    apply: true,
    check,
  });
  const applied = outcome.apply?.status === 'applied' || outcome.apply?.status === 'up-to-date';
  return {
    findings: applied ? [] : outcome.findings,
    data: { written: applied, fixes: edits.length, migration: open.file },
  };
}

/** The `fix` command body. */
export async function fixCommand(env: CommandEnv, flags: FixFlags): Promise<CommandResult> {
  if (mode(flags) === 'write') return fixWriteCommand(env, flags);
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

async function fixWriteCommand(env: CommandEnv, flags: FixFlags): Promise<CommandResult> {
  const only = selectRules(env.rules, flags.only);
  const before = await runCheckCommand(env, flags);
  const plan: FixPlan =
    before.tree === undefined
      ? { fixes: [], skipped: [] }
      : planFixes(before.tree, before.findings, only === undefined ? {} : { only });
  const written = await writeFixes(env, plan);
  const after = await runCheckCommand(env, flags);
  const data = { ...checkData(after), write: written.data, skipped: [...plan.skipped] };
  const report = checkReport(
    env,
    { ...after, findings: [...written.findings, ...after.findings] },
    { command: 'fix', flags, data },
  );
  return { report: { ...report, plan: planOperations(plan) } };
}

export function register(program: Command, ctx: CliContext): void {
  const command = addCheckOptions(
    program
      .command('fix')
      .description(
        'plan the fixes of fixable findings as migration changes (--plan), or append them and re-apply (--write)',
      )
      .option('--plan', 'print the fixes and the changes they would append (read-only)')
      .option('--write', 'append the fixes to the migration (note: fix <rule-id>), re-apply and re-check')
      .option('--only <sel,...>', 'fix only these rules; includes their conditional fixes', collect),
  );
  command.action((flags: FixFlags) => {
    ctx.action('fix', (env) => fixCommand(env, flags), { writes: flags.write === true });
  });
}
