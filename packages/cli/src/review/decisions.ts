/**
 * Section 8 (AD §13.1, §9.7 step 4): the conflict resolutions recorded under `resolutions:` in the migrations of the
 * range, with the chosen side and the classification of the decided file's change in this diff.
 */
import type { ChangeClass } from '../compare/index.ts';
import { optional } from '../util/index.ts';
import type { Side } from './side.ts';
import type { DecisionItem, EndpointItem, MigrationItem, ModelItem } from './types.ts';

export interface DecisionsInput {
  readonly base: Side;
  readonly head: Side;
  readonly migrations: readonly MigrationItem[];
  readonly endpoints: readonly EndpointItem[];
  readonly models: readonly ModelItem[];
}

const MOVE_CLASSES: Readonly<Record<ModelItem['move'], ChangeClass | 'none'>> = {
  major: 'breaking',
  revision: 'non-breaking',
  new: 'non-breaking',
  deleted: 'breaking',
  none: 'none',
};

/** The class of the change a decision is about: its endpoint's class, its model's move, or `none`. */
function classOf(input: DecisionsInput, file: string): ChangeClass | 'none' {
  const endpoint = input.endpoints.find((item) => item.files.includes(file));
  if (endpoint !== undefined) return endpoint.class;
  const model = input.models.find((item) => item.file === file);
  return model === undefined ? 'none' : MOVE_CLASSES[model.move];
}

export function decisionsSection(input: DecisionsInput): DecisionItem[] {
  return input.migrations.flatMap((item) => {
    const migration = input.head.migrations.get(item.tag) ?? input.base.migrations.get(item.tag);
    return (migration?.resolutions ?? []).map((resolution) => ({
      id: `decision:${item.tag}:${resolution.id}`,
      migration: item.tag,
      conflict: resolution.id,
      kind: resolution.kind,
      file: resolution.file,
      path: resolution.path,
      take: resolution.take,
      ...optional('value', resolution.value),
      ...optional('targetMigration', resolution.targetMigration),
      ...optional('note', resolution.note),
      class: classOf(input, resolution.file),
    }));
  });
}
