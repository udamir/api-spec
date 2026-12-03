/**
 * `aspec conflicts [--only-open]` and `aspec resolve <id> (--take target|migration | --value-file <file> | --drop)`
 * (AD §9.7 step 4, §12.4): the open conflict blocks of the migration in rebase (or of the open migration), with the
 * resolutions already recorded, as JSON records and Markdown for people (values in fences, commands in code spans);
 * a resolution rewrites or drops the change and records it, through a transaction.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Manifest } from '../layout/index.ts';
import {
  openMigration,
  readMigration,
  resolveTarget,
  writeMigration,
  type ConflictBlock,
  type OpenResult,
  type Resolution,
} from '../migrate/index.ts';
import { mdEscape, mdFencedBlock, mdInlineCode, type Finding } from '../report/index.ts';
import { FsStore } from '../store/index.ts';
import { runTransaction } from '../txn/index.ts';
import { AspecError, optional, type Json, type JsonObject } from '../util/index.ts';
import type { GitContext } from '../vcs/index.ts';
import { parseYaml } from '../yaml/index.ts';
import { conflictRecord, rbFinding, resolveCommand } from './findings.ts';
import { offeredChoices, resolveConflict } from './resolve.ts';
import { readState } from './state.ts';
import type { Choice } from './types.ts';

export interface ConflictsInput {
  readonly root: string;
  readonly git: GitContext;
  readonly manifest: Manifest;
  /** `--migration <file>` */
  readonly migration?: string;
}

/** The migration whose conflicts are meant: the rebase's, else `--migration`, else the open migration. */
export async function conflictMigration(input: ConflictsInput): Promise<OpenResult> {
  const store = new FsStore(input.root);
  const state = await readState(input.root);
  const file = state?.migration ?? input.migration;
  if (file !== undefined) return readMigration(store, file);
  const target = await resolveTarget(input.git);
  return openMigration({ store, git: input.git, ...optional('target', target) });
}

export interface ConflictList {
  readonly migration: string;
  readonly inRebase: boolean;
  readonly open: readonly ConflictBlock[];
  readonly resolved: readonly Resolution[];
}

/** The open conflicts and the recorded resolutions. */
export async function listConflicts(
  input: ConflictsInput,
): Promise<ConflictList | { readonly findings: readonly Finding[] }> {
  const open = await conflictMigration(input);
  if (!open.ok) return { findings: open.findings };
  return {
    migration: open.file,
    inRebase: (await readState(input.root)) !== undefined,
    open: open.migration.conflict ?? [],
    resolved: open.migration.resolutions ?? [],
  };
}

function resolutionRecord(resolution: Resolution): JsonObject {
  return {
    id: resolution.id,
    kind: resolution.kind,
    file: resolution.file,
    path: resolution.path,
    take: resolution.take,
    ...optional('value', resolution.value),
    ...optional('targetMigration', resolution.targetMigration),
    ...optional('note', resolution.note),
  };
}

/** `report.data` of `aspec conflicts`. */
export function conflictsData(list: ConflictList, onlyOpen: boolean): JsonObject {
  return {
    migration: list.migration,
    inRebase: list.inRebase,
    open: list.open.map(conflictRecord),
    ...(onlyOpen ? {} : { resolved: list.resolved.map(resolutionRecord) }),
  };
}

function valueLines(label: string, value: Json | undefined): string[] {
  return value === undefined ? [`- ${label}: absent`] : [`- ${label}:`, '', mdFencedBlock(value), ''];
}

function blockMarkdown(block: ConflictBlock): string[] {
  const commands = offeredChoices(block).map((take) => resolveCommand(block.id, take));
  return [
    `### ${mdInlineCode(block.id)} ${block.kind}`,
    '',
    `- file: ${mdInlineCode(block.file)}, path: ${mdInlineCode(block.path)}`,
    ...(block.targetMigration === undefined ? [] : [`- caused by: ${mdInlineCode(block.targetMigration)}`]),
    ...(block.endpoints === undefined
      ? []
      : [`- endpoints: ${block.endpoints.map((route) => mdInlineCode(route)).join(', ')}`]),
    ...(block.note === undefined ? [] : [`- note: ${mdInlineCode(block.note)}`]),
    ...valueLines('base', block.base),
    ...valueLines('target', block.target),
    ...valueLines('migration', block.migration),
    '- resolve with one of:',
    ...commands.map((command) => `  - ${mdInlineCode(command)}`),
    '',
  ];
}

/** The Markdown of `aspec conflicts`. */
export function conflictsMarkdown(list: ConflictList, onlyOpen: boolean): string {
  const resolved = onlyOpen
    ? []
    : [
        `## ${mdEscape('Resolved')} (${list.resolved.length})`,
        '',
        ...list.resolved.map(
          (item) =>
            `- ${mdInlineCode(item.id)} ${item.kind} ${mdInlineCode(item.file)} ${mdInlineCode(item.path)}: ${mdEscape(item.take)}`,
        ),
        '',
      ];
  const lines = [
    `# Conflicts of ${mdInlineCode(list.migration)}`,
    '',
    `## Open (${list.open.length})`,
    '',
    ...list.open.flatMap(blockMarkdown),
    ...resolved,
  ];
  return `${lines.join('\n').trimEnd()}\n`;
}

/** The value of `--value-file` (one YAML value), or RB-005 `bad-value`; RT-002 when the file is missing. */
export async function readValueFile(root: string, path: string): Promise<{ value: Json } | { finding: Finding }> {
  const text = await readFile(join(root, path), 'utf8').catch(() => undefined);
  if (text === undefined) throw new AspecError('missing', { rule: 'RT-002', template: 'file-missing', file: path });
  const parsed = parseYaml(text);
  return parsed.ok ? { value: parsed.value } : { finding: rbFinding('RB-005', 'bad-value', { file: path }) };
}

export interface ResolveInput extends ConflictsInput {
  readonly id: string;
  readonly choice: Choice;
}

export interface ResolveResult {
  readonly findings: readonly Finding[];
  readonly migration?: string;
  readonly resolution?: Resolution;
  readonly remaining: readonly ConflictBlock[];
}

/** `aspec resolve`: applies one choice to one conflict and writes the migration. */
export async function runResolve(input: ResolveInput): Promise<ResolveResult> {
  const open = await conflictMigration(input);
  if (!open.ok) return { findings: open.findings, remaining: [] };
  const resolved = resolveConflict(open.migration, input.id, input.choice);
  if (!resolved.ok)
    return {
      findings: [rbFinding('RB-005', resolved.template, { actual: input.id })],
      migration: open.file,
      remaining: open.migration.conflict ?? [],
    };
  const text = writeMigration(resolved.migration, open.text);
  const written = await runTransaction({
    root: input.root,
    command: 'resolve',
    mode: 'resolution',
    stage: (overlay) => overlay.write(open.file, text),
    write: true,
  });
  return {
    findings: written.findings,
    migration: open.file,
    resolution: resolved.resolution,
    remaining: resolved.migration.conflict ?? [],
  };
}
