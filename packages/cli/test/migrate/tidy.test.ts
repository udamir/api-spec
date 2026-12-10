import { describe, expect, it } from 'vite-plus/test';
import { ordersBase } from '../support/migrate.ts';
import { DEFAULT_LAYOUT } from '../../src/layout/index.ts';
import { tidyMigration } from '../../src/migrate/tidy.ts';
import type { ChangeGroup } from '../../src/migrate/types.ts';

const SCHEDULE = 'schemas/Schedule.yaml';
const MONEY = 'schemas/Money.yaml';

async function tidied(changes: readonly ChangeGroup[]) {
  const base = await ordersBase();
  const migration = { migration: 'LB-1', tag: 'LB-1', title: 't', base: 'base', changes };
  return tidyMigration({ base, migration, file: 'migrations/LB-1.yaml', layout: DEFAULT_LAYOUT });
}

describe('tidyMigration', () => {
  it('keeps every fold that preserves the result when another one does not', async () => {
    const descriptions: ChangeGroup[] = [
      { file: SCHEDULE, add: [{ path: '/description', value: 'A' }] },
      { file: SCHEDULE, update: [{ path: '/description', value: 'B' }] },
    ];
    // removing and adding `amount` moves it to the end: folding the pair away would change the result
    const reorder: ChangeGroup[] = [
      { file: MONEY, remove: [{ path: '/properties/amount' }] },
      { file: MONEY, add: [{ path: '/properties/amount', value: { type: 'number', minimum: 0 } }] },
    ];
    const result = await tidied([...descriptions, ...reorder]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.changed).toBe(true);
    expect(result.migration.changes).toEqual([
      { file: SCHEDULE, add: [{ path: '/description', value: 'B' }] },
      ...reorder,
    ]);
    const alone = await tidied(descriptions);
    expect(alone.ok && alone.migration.changes).toEqual([
      { file: SCHEDULE, add: [{ path: '/description', value: 'B' }] },
    ]);
    const minimal = await tidied(reorder);
    expect(minimal.ok && minimal.changed).toBe(false);
  });
});
