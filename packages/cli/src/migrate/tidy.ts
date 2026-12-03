/**
 * `aspec migration tidy` (MCD §9): the migration rewritten as an equivalent minimal one. Groups merge and changes fold
 * (`fold.ts`), changes with no effect at the base and empty groups are dropped (RV-018), and the result is proven
 * equivalent by applying both in memory and comparing every file (model files by version, content and history
 * versions; other files byte for byte). When the full fold is not equivalent, only the drops are kept; when even that
 * differs, tidy refuses (exit 4) and nothing is written.
 */
import type { Layout } from '../layout/index.ts';
import type { ChangeRef } from '../report/index.ts';
import { CHANGE_LISTS } from '../revision/index.ts';
import { canonicalJson, optional } from '../util/index.ts';
import { applyToBase, sameBytes, type BaseTree, type Expected, type ExpectedOk } from './expected.ts';
import { foldGroups, groupHead, type ContextOf } from './fold.ts';
import { sameContent } from './replay.ts';
import type { Context } from '../oas/index.ts';
import { contentContext, newFile, type StateFile } from './state.ts';
import type { ChangeGroup, Migration } from './types.ts';
import { migrationJson } from './write.ts';

export interface TidyInput {
  readonly base: BaseTree;
  readonly migration: Migration;
  readonly file: string;
  readonly layout: Layout;
}

export type TidyResult =
  | {
      readonly ok: true;
      readonly migration: Migration;
      /** Changes dropped because they have no effect at the base */
      readonly dropped: readonly ChangeRef[];
      readonly changed: boolean;
      readonly expected: ExpectedOk;
    }
  /** The migration does not apply (its findings), or the tidied one is not equivalent (`equivalent: false`) */
  | { readonly ok: false; readonly expected: Expected; readonly equivalent: boolean };

/** The content context of the file a group addresses, at the base or as the group creates it. */
export function contextResolver(base: BaseTree, layout: Layout): ContextOf {
  return (group) => (group.new === true ? createdContext(base, group, layout) : existingContext(base, group.file));
}

function createdContext(base: BaseTree, group: ChangeGroup, layout: Layout): Context | undefined {
  const source = group.from === undefined ? undefined : base.state.get(group.from);
  const created = newFile(group.file, group.content ?? source?.content ?? null, layout);
  return created === undefined ? undefined : contentContext(created);
}

function existingContext(base: BaseTree, path: string): Context | undefined {
  const file = base.state.get(path);
  return file === undefined || file.raw !== undefined ? undefined : contentContext(file);
}

function withoutItems(group: ChangeGroup, index: number, dropped: readonly ChangeRef[]): ChangeGroup {
  const update = (group.update ?? []).filter(
    (_, at) => !dropped.some((ref) => ref.group === index && ref.list === 'update' && ref.index === at),
  );
  return {
    ...groupHead(group),
    ...optional('rename', group.rename),
    ...optional('remove', group.remove),
    ...(update.length > 0 ? { update } : {}),
    ...optional('add', group.add),
  };
}

function hasEffect(group: ChangeGroup): boolean {
  return group.new === true || group.delete === true || CHANGE_LISTS.some((list) => (group[list] ?? []).length > 0);
}

/** Two results are equivalent: the same files, model files with the same version, content and history versions. */
export function equivalent(a: ExpectedOk, b: ExpectedOk): boolean {
  const paths = new Set([...a.files.keys(), ...b.files.keys()]);
  return [...paths].every((path) => samePath(a, b, path));
}

function historyVersions(file: StateFile): string {
  /* v8 ignore next -- called for model files */
  return canonicalJson((file.model?.history ?? []).map((record) => [record.version, record.entry.tag]));
}

function sameModel(left: StateFile, right: StateFile): boolean {
  return (
    left.model?.version === right.model?.version &&
    historyVersions(left) === historyVersions(right) &&
    sameContent(left.content, right.content, { kind: left.kind, model: true })
  );
}

function samePath(a: ExpectedOk, b: ExpectedOk, path: string): boolean {
  const left = a.derived.state.get(path);
  const right = b.derived.state.get(path);
  if (left?.model !== undefined && right?.model !== undefined) return sameModel(left, right);
  const x = a.files.get(path);
  const y = b.files.get(path);
  return x !== undefined && y !== undefined && sameBytes(x, y);
}

function dropNoEffect(
  input: TidyInput,
  changes: readonly ChangeGroup[],
): { changes: ChangeGroup[]; dropped: readonly ChangeRef[]; expected: Expected } {
  const migration = { ...input.migration, changes };
  const expected = applyToBase({ base: input.base, migration, file: input.file, layout: input.layout });
  /* v8 ignore next -- a fold of a migration that applies applies too; kept as a guard */
  if (!expected.ok) return { changes: [...changes], dropped: [], expected };
  const dropped = expected.applied.noEffect;
  const kept = changes.map((group, index) => withoutItems(group, index, dropped)).filter(hasEffect);
  return { changes: kept, dropped, expected };
}

function attempt(input: TidyInput, changes: readonly ChangeGroup[], reference: ExpectedOk) {
  const { changes: kept, dropped } = dropNoEffect(input, changes);
  const migration = { ...input.migration, changes: kept };
  const expected = applyToBase({ base: input.base, migration, file: input.file, layout: input.layout });
  /* v8 ignore next -- folds keep the result (equivalent); the comparison is the proof of MCD §9 */
  return expected.ok && equivalent(reference, expected) ? { migration, dropped, expected } : undefined;
}

/** The changes with only the groups of one file folded (in place of its first group). */
function foldFile(changes: readonly ChangeGroup[], file: string, contextOf: ContextOf): readonly ChangeGroup[] {
  const own = changes.filter((group) => group.file === file);
  const first = changes.findIndex((group) => group.file === file);
  const folded = foldGroups(own, contextOf);
  return changes.flatMap((group, index) => {
    if (group.file !== file) return [group];
    return index === first ? folded : [];
  });
}

/**
 * The fold of every file whose own fold keeps the result, when folding all of them at once does not: one fold that
 * changes the result (a remove and add that moves a member) no longer keeps every other redundancy (MCD §9).
 */
function foldPerFile(input: TidyInput, reference: ExpectedOk, contextOf: ContextOf): readonly ChangeGroup[] {
  let changes: readonly ChangeGroup[] = input.migration.changes;
  for (const file of new Set(changes.map((group) => group.file))) {
    const candidate = foldFile(changes, file, contextOf);
    if (attempt(input, candidate, reference) !== undefined) changes = candidate;
  }
  return changes;
}

/** Tidies a migration against its base. */
export function tidyMigration(input: TidyInput): TidyResult {
  const reference = applyToBase(input);
  if (!reference.ok) return { ok: false, expected: reference, equivalent: true };
  const contextOf = contextResolver(input.base, input.layout);
  const folded = foldGroups(input.migration.changes, contextOf);
  // the per-file folds start from the migration itself, so they fall back to it when no fold keeps the result
  const result =
    attempt(input, folded, reference) ?? attempt(input, foldPerFile(input, reference, contextOf), reference);
  /* v8 ignore next -- the refusal (exit 4) when not even the unfolded migration is equivalent */
  if (result === undefined) return { ok: false, expected: reference, equivalent: false };
  const changed = canonicalJson(migrationJson(result.migration)) !== canonicalJson(migrationJson(input.migration));
  return { ok: true, ...result, changed };
}
