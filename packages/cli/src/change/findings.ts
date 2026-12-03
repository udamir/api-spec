/**
 * Findings and records of the rebase commands: RB-001 per open conflict with the exact resolve commands as choices,
 * RV-020 for blocks `--continue` meets, RB-002 for what the replay did without a person (R2, R3, R5), and the conflict
 * records `aspec conflicts` lists (AD §12.4: id, kind, file and identity path, the three values, the target migration,
 * the endpoints, the commands).
 */
import type { ConflictBlock, ResolutionTake } from '../migrate/index.ts';
import { createFinding, type Finding, type FindingInput, type RemediationChoice } from '../report/index.ts';
import { childPointer, optional, type Json, type JsonObject } from '../util/index.ts';
import { offeredChoices } from './resolve.ts';
import { CHANGE_REGISTRY } from './rules.ts';
import type { ReplayNote } from './types.ts';

/** A finding of the change module's registry. */
export function rbFinding(rule: string, template: string, extra: Omit<FindingInput, 'template'> = {}): Finding {
  return createFinding(CHANGE_REGISTRY.require(rule), { template, ...extra });
}

const FLAGS: Readonly<Record<ResolutionTake, string>> = {
  target: '--take target',
  migration: '--take migration',
  value: '--value-file <file>',
  drop: '--drop',
};

/** The exact command of a choice. */
export function resolveCommand(id: string, take: ResolutionTake): string {
  return `aspec resolve ${id} ${FLAGS[take]}`;
}

/** The choices of a block, each with its command. */
export function choicesOf(block: ConflictBlock): RemediationChoice[] {
  return offeredChoices(block).map((take) => ({ label: take, command: resolveCommand(block.id, take) }));
}

/** The JSON record of a block, with its commands. */
export function conflictRecord(block: ConflictBlock): JsonObject {
  return {
    id: block.id,
    kind: block.kind,
    file: block.file,
    path: block.path,
    change: { group: block.change.group, list: block.change.list, index: block.change.index },
    ...optional('base', block.base),
    ...optional('target', block.target),
    ...optional('migration', block.migration),
    ...optional('targetMigration', block.targetMigration),
    ...(block.endpoints === undefined ? {} : { endpoints: [...block.endpoints] }),
    ...optional('note', block.note),
    commands: offeredChoices(block).map((take) => resolveCommand(block.id, take)),
  };
}

function context(block: ConflictBlock): { readonly context?: { readonly route: string } } {
  const route = block.endpoints?.[0];
  return route === undefined ? {} : { context: { route } };
}

/** The suggested action per kind: K3 offers retargeting, K5 the next endpoint version (AD §9.6). */
const ACTIONS: Readonly<Partial<Record<ConflictBlock['kind'], string>>> = {
  K3: 'Retarget the changes onto the endpoint version the target created (aspec resolve <id> --take target), or drop the group.',
  K5: 'Create the next version of the endpoint (a group with new: true and from: the endpoint file, the old one deprecated) and move the breaking change onto it; then drop this change (aspec resolve <id> --drop).',
};

/** RB-001 for each open conflict, at its block in the migration file. */
export function conflictFindings(file: string, blocks: readonly ConflictBlock[]): Finding[] {
  return blocks.map((block, index) =>
    rbFinding('RB-001', block.kind, {
      file,
      pointer: childPointer('/conflict', index),
      ...context(block),
      actual: conflictRecord(block),
      choices: choicesOf(block),
      command: resolveCommand(block.id, 'target'),
      ...optional('action', ACTIONS[block.kind]),
    }),
  );
}

/** RV-020 for blocks that remain when `--continue` runs. */
export function openConflictFindings(file: string, blocks: readonly ConflictBlock[]): Finding[] {
  return blocks.map((block, index) =>
    rbFinding('RV-020', 'open', {
      file,
      pointer: childPointer('/conflict', index),
      actual: block.id,
      choices: choicesOf(block),
    }),
  );
}

function noteRecord(note: ReplayNote): Json {
  return {
    list: note.list,
    ...(note.from === undefined ? {} : { from: { file: note.from.file, path: note.from.path } }),
    ...optional('targetMigration', note.targetMigration),
  };
}

/** RB-002 for the replay cases worth a reviewer's look: R2, R3 and R5 (R1 and R4 are counted only). */
export function noteFindings(notes: readonly ReplayNote[]): Finding[] {
  return notes.flatMap((note) =>
    note.case === 'R1' || note.case === 'R4'
      ? []
      : [rbFinding('RB-002', note.case, { file: note.file, pointer: note.path, actual: noteRecord(note) })],
  );
}
