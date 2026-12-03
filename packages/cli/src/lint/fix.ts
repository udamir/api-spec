/**
 * The fix planner (AD §11.4 steps 2–3, §16.6 remediation): for every fixable finding, the tree edits that fix it
 * (file, pointer, operation, value) with the SHA-256 of the file they were computed against, and the same edits as a
 * migration change group. Findings apply derives away (versions, root index, supersede links) are fixed by re-applying.
 * Safe fixes are always planned, conditional ones only when selected with `--only`, manual ones carry candidate
 * choices. Writing (capture into the migration, re-apply, gate) is the next layer's; this module only plans.
 */
import type { Tree } from '../layout/index.ts';
import type { Finding } from '../report/index.ts';
import { childPointer, getAtPointer, isJsonArray, isJsonObject, isString, optional } from '../util/index.ts';
import { changeGroup } from './changes.ts';
import type { FixPlan, PlannedFix, TreeEdit } from './types.ts';

const REAPPLY: ReadonlySet<string> = new Set(['RV-001', 'RV-002', 'RV-007', 'RV-010', 'TR-016']);
const REAPPLY_COMMAND = 'aspec migration apply';

export interface FixOptions {
  /** Rule ids selected with `--only`: only these are planned, and their conditional fixes too */
  readonly only?: ReadonlySet<string>;
}

type Planner = (tree: Tree, finding: Finding) => readonly TreeEdit[] | undefined;
type Choices = readonly (readonly [string, readonly TreeEdit[]])[];
type ChoiceMaker = (tree: Tree, finding: Finding, where: At) => Choices;

function at(finding: Finding): At | undefined {
  const { file, pointer } = finding.location;
  return file === undefined || pointer === undefined ? undefined : { file, pointer };
}

/** SC-011: add the missing mapping entries (or the whole mapping). */
function explicitMapping(_tree: Tree, finding: Finding): readonly TreeEdit[] | undefined {
  const where = at(finding);
  if (where === undefined || !isJsonObject(finding.expected)) return undefined;
  const mapping = childPointer(where.pointer, 'mapping');
  if (!isJsonObject(finding.actual))
    return [{ file: where.file, pointer: mapping, op: 'add', value: finding.expected }];
  return Object.entries(finding.expected).map(([name, ref]) => ({
    file: where.file,
    pointer: childPointer(mapping, name),
    op: 'add' as const,
    value: ref,
  }));
}

/** TR-003: a root rename to the canonical path. */
function canonicalRename(_tree: Tree, finding: Finding): readonly TreeEdit[] | undefined {
  const file = finding.location.file;
  if (file === undefined || !isString(finding.expected)) return undefined;
  return [{ file, pointer: '', op: 'rename', to: finding.expected }];
}

const PLANNERS: Readonly<Record<string, Planner>> = { 'SC-011': explicitMapping, 'TR-003': canonicalRename };

interface At {
  readonly file: string;
  readonly pointer: string;
}

function remove(where: At, pointer = where.pointer): readonly TreeEdit[] {
  return [{ file: where.file, pointer, op: 'remove' }];
}

function siblingRemovals(_tree: Tree, finding: Finding, where: At): Choices {
  const keys = isJsonArray(finding.actual) ? finding.actual.filter(isString) : [];
  const edits = keys.flatMap((key) => remove(where, childPointer(where.pointer, key)));
  return [['Remove the validation keywords next to the reference', edits]];
}

function requiredChoices(tree: Tree, finding: Finding, where: At): Choices {
  if (finding.message.template === 'target-required-excluded')
    return [['Drop the exclusion of the field', remove(where)]];
  const name = finding.actual;
  const required = getAtPointer(tree.files.get(where.file)?.value ?? null, where.pointer);
  if (!isString(name) || !isJsonArray(required)) return [];
  const projection = where.pointer.slice(0, where.pointer.lastIndexOf('/'));
  const drop = remove(where, childPointer(where.pointer, required.indexOf(name)));
  const include = remove(where, childPointer(childPointer(projection, 'properties'), name));
  const excluded = finding.message.template === 'required-excluded';
  return excluded
    ? [
        ['Drop the field from required', drop],
        ['Drop the exclusion of the field', include],
      ]
    : [['Drop the field from required', drop]];
}

const CHOICES: Readonly<Record<string, ChoiceMaker>> = {
  'SC-010': (_tree, _finding, where) => [['Remove the keyword', remove(where)]],
  'SC-012': siblingRemovals,
  'SC-013': (_tree, _finding, where) => [['Remove the default', remove(where)]],
  'ME-007': requiredChoices,
  'ME-009': (_tree, _finding, where) => [['Remove the excluded property', remove(where)]],
};

function base(finding: Finding): Pick<PlannedFix, 'finding' | 'rule' | 'fixability'> {
  return { finding: finding.id, rule: finding.rule, fixability: finding.remediation.fixability };
}

/** A manual finding's candidate choices, each with its edits and change group. */
function manualFix(tree: Tree, finding: Finding): PlannedFix | undefined {
  const where = at(finding);
  const make = CHOICES[finding.rule];
  if (where === undefined || make === undefined) return undefined;
  const file = tree.files.get(where.file);
  const choices = make(tree, finding, where)
    .filter(([, edits]) => edits.length > 0)
    .map(([label, edits]) => ({
      label,
      edits,
      ...optional('changes', file === undefined ? undefined : changeGroup(file, edits)),
    }));
  if (choices.length === 0) return undefined;
  const located = { ...optional('file', file?.path), ...optional('sha256', file?.sha256) };
  return { ...base(finding), kind: 'manual', ...located, edits: [], choices };
}

function planOne(tree: Tree, finding: Finding): PlannedFix | undefined {
  if (REAPPLY.has(finding.rule)) return { ...base(finding), kind: 'reapply', edits: [], command: REAPPLY_COMMAND };
  const edits = PLANNERS[finding.rule]?.(tree, finding);
  const file = edits?.[0] === undefined ? undefined : tree.files.get(edits[0].file);
  if (edits === undefined || file === undefined) return manualFix(tree, finding);
  const changes = changeGroup(file, edits);
  const fields = { file: file.path, sha256: file.sha256, edits, ...optional('changes', changes) };
  return { ...base(finding), kind: 'edit', ...fields, command: `aspec fix --write --only ${finding.rule}` };
}

function selected(finding: Finding, options: FixOptions): boolean {
  if (options.only !== undefined) return options.only.has(finding.rule);
  return finding.remediation.fixability !== 'conditional';
}

/** The fix plan of a set of findings, in the findings' order. */
export function planFixes(tree: Tree, findings: readonly Finding[], options: FixOptions = {}): FixPlan {
  const fixes: PlannedFix[] = [];
  const skipped: string[] = [];
  for (const finding of findings) {
    const fix = planOne(tree, finding);
    if (fix === undefined) continue;
    if (selected(finding, options)) fixes.push(fix);
    else skipped.push(finding.id);
  }
  return { fixes, skipped };
}

/** The finding with its planned patch and choices in the remediation (AD §16.6). */
export function withRemediation(finding: Finding, fix: PlannedFix | undefined): Finding {
  if (fix === undefined) return finding;
  const patch =
    fix.file !== undefined && fix.sha256 !== undefined && fix.changes !== undefined
      ? { file: fix.file, sha256: fix.sha256, changes: fix.changes }
      : undefined;
  const choices = fix.choices?.map((choice) => ({
    label: choice.label,
    ...optional(
      'patch',
      fix.file !== undefined && fix.sha256 !== undefined && choice.changes !== undefined
        ? { file: fix.file, sha256: fix.sha256, changes: choice.changes }
        : undefined,
    ),
  }));
  return {
    ...finding,
    remediation: {
      ...finding.remediation,
      ...optional('command', fix.command),
      ...optional('patch', patch),
      ...optional('choices', choices),
    },
  };
}
