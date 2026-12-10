/**
 * Resolutions on migration values: every choice for item conflicts (add, update, remove, rename) and
 * group conflicts (new, delete), K4/K5 kept or replaced, the offered choices, remaining blocks relocated, a repeated id
 * recorded once, and refusals (unknown id, a choice not offered, a block whose location holds no change).
 */
import { describe, expect, it } from 'vite-plus/test';
import type { ChangeGroup, ConflictBlock, Migration } from '../../src/migrate/index.ts';
import { offeredChoices, resolveConflict } from '../../src/change/resolve.ts';
import type { Choice } from '../../src/change/types.ts';

const FILE = 'schemas/Order.yaml';

function block(id: string, extra: Partial<ConflictBlock> & Pick<ConflictBlock, 'change'>): ConflictBlock {
  return { id, kind: 'K1', file: FILE, path: '/description', ...extra };
}

function migration(changes: readonly ChangeGroup[], conflict: readonly ConflictBlock[]): Migration {
  return { migration: 'FE-1', tag: 'FE-1', title: 't', base: 'b', changes, conflict };
}

function resolved(value: Migration, id: string, choice: Choice): Migration {
  const outcome = resolveConflict(value, id, choice);
  if (!outcome.ok) throw new Error(outcome.template);
  return outcome.migration;
}

const UPDATE: ChangeGroup = { file: FILE, update: [{ path: '/description', value: 'Mine' }] };
const K1 = block('a1', {
  change: { group: 0, list: 'update', index: 0 },
  base: 'Old',
  target: 'Theirs',
  migration: 'Mine',
});

describe('resolve: item conflicts', () => {
  it('drops the change for --take target and --drop, and records the decision', () => {
    for (const take of ['target', 'drop'] as const) {
      const after = resolved(migration([UPDATE], [K1]), 'a1', { take });
      expect(after.changes).toEqual([]);
      expect(after.conflict).toBeUndefined();
      expect(after.resolutions).toEqual([{ id: 'a1', kind: 'K1', file: FILE, path: '/description', take }]);
    }
  });

  it('writes the migration value or a chosen one against the target node (without version fragments)', () => {
    expect(resolved(migration([UPDATE], [K1]), 'a1', { take: 'migration' }).changes).toEqual([UPDATE]);
    const valued = resolved(migration([UPDATE], [{ ...K1, targetMigration: 'TG-1', note: 'n' }]), 'a1', {
      take: 'value',
      value: { $ref: './Money.yaml#/v1.2' },
    });
    expect(valued.changes).toEqual([
      { file: FILE, update: [{ path: '/description', value: { $ref: './Money.yaml' } }] },
    ]);
    expect(valued.resolutions).toEqual([
      {
        id: 'a1',
        kind: 'K1',
        file: FILE,
        path: '/description',
        take: 'value',
        value: { $ref: './Money.yaml' },
        targetMigration: 'TG-1',
        note: 'n',
      },
    ]);
  });

  it('turns an update of a node the target removed into an add, and keeps a removal of a node the target changed', () => {
    const removed = block('b2', {
      kind: 'K2',
      change: { group: 0, list: 'update', index: 0 },
      base: 'Old',
      migration: 'Mine',
    });
    expect(resolved(migration([UPDATE], [removed]), 'b2', { take: 'migration' }).changes).toEqual([
      { file: FILE, add: [{ path: '/description', value: 'Mine' }] },
    ]);
    const removal: ChangeGroup = { file: FILE, remove: [{ path: '/description' }] };
    const changed = block('c3', {
      kind: 'K2',
      change: { group: 0, list: 'remove', index: 0 },
      base: 'Old',
      target: 'New',
    });
    expect(resolved(migration([removal], [changed]), 'c3', { take: 'migration' }).changes).toEqual([
      { file: FILE, remove: [{ path: '/description' }] },
    ]);
    const neither = block('d4', { kind: 'K2', change: { group: 0, list: 'remove', index: 0 } });
    expect(resolved(migration([removal], [neither]), 'd4', { take: 'migration' }).changes).toEqual([]);
  });

  it('resolves a rename: K1 writes the new member and removes the source, K2 adds the new member', () => {
    const rename: ChangeGroup = { file: FILE, rename: [{ path: '/properties/a', to: 'b' }] };
    const k1 = block('e5', {
      change: { group: 0, list: 'rename', index: 0 },
      path: '/properties/b',
      target: 1,
      migration: 2,
    });
    expect(resolved(migration([rename], [k1]), 'e5', { take: 'migration' }).changes).toEqual([
      { file: FILE, remove: [{ path: '/properties/a' }], update: [{ path: '/properties/b', value: 2 }] },
    ]);
    const k2 = { ...k1, id: 'f6', kind: 'K2' as const, target: undefined };
    const { target: _target, ...absent } = k2;
    expect(resolved(migration([rename], [absent]), 'f6', { take: 'value', value: 3 }).changes).toEqual([
      { file: FILE, add: [{ path: '/properties/b', value: 3 }] },
    ]);
  });

  it('replaces a K4 or K5 change for --value-file, and does not keep it (the gate would refuse it again)', () => {
    const k4 = block('g7', { kind: 'K4', change: { group: 0, list: 'update', index: 0 }, target: 'Theirs' });
    expect(resolveConflict(migration([UPDATE], [k4]), 'g7', { take: 'migration' })).toEqual({
      ok: false,
      template: 'not-applicable',
    });
    expect(resolved(migration([UPDATE], [k4]), 'g7', { take: 'value', value: 'Other' }).changes).toEqual([
      { file: FILE, update: [{ path: '/description', value: 'Other' }] },
    ]);
    const k5 = { ...k4, id: 'h8', kind: 'K5' as const };
    expect(resolveConflict(migration([UPDATE], [k5]), 'h8', { take: 'migration' })).toMatchObject({ ok: false });
    expect(resolved(migration([UPDATE], [k5]), 'h8', { take: 'drop' }).changes).toEqual([]);
  });

  it('relocates the blocks that remain and records a repeated id once', () => {
    const two: ChangeGroup = {
      file: FILE,
      update: [
        { path: '/description', value: 'Mine' },
        { path: '/title', value: 'Title' },
      ],
    };
    const second = block('i9', { change: { group: 0, list: 'update', index: 1 }, path: '/title' });
    const value = {
      ...migration([two], [K1, second]),
      resolutions: [{ id: 'i9', kind: 'K1' as const, file: FILE, path: '/title', take: 'drop' as const }],
    };
    const after = resolved(value, 'a1', { take: 'drop' });
    expect(after.conflict).toEqual([{ ...second, change: { group: 0, list: 'update', index: 0 } }]);
    const last = resolved(after, 'i9', { take: 'target' });
    expect(last.resolutions?.map((item) => `${item.id} ${item.take}`)).toEqual(['a1 drop', 'i9 target']);
  });
});

describe('resolve: group conflicts', () => {
  const create: ChangeGroup = {
    file: 'api/v2/get.yaml',
    new: true,
    from: 'api/get.yaml',
    add: [{ path: '/description', value: 'v2' }],
  };
  const k3 = block('j1', {
    kind: 'K3',
    file: 'api/v2/get.yaml',
    path: '',
    change: { group: 0, list: 'new', index: 0 },
    target: { file: 'api/v2/other.yaml', route: 'GET /v2/x' },
  });

  it('K3 --take target retargets the group onto the endpoint that exists; --drop drops it', () => {
    expect(resolved(migration([{ ...create, note: 'n' }], [k3]), 'j1', { take: 'target' }).changes).toEqual([
      { file: 'api/v2/other.yaml', note: 'n', add: [{ path: '/description', value: 'v2' }] },
    ]);
    expect(resolved(migration([create], [k3]), 'j1', { take: 'drop' }).changes).toEqual([]);
    const { target: _target, ...unknown } = k3;
    expect(resolved(migration([create], [unknown]), 'j1', { take: 'target' }).changes).toEqual([]);
  });

  it('a delete the target changed: --take migration keeps it, --take target drops it', () => {
    const remove: ChangeGroup = { file: FILE, delete: true };
    const k2 = block('k2', { kind: 'K2', path: '', change: { group: 0, list: 'delete', index: 0 }, target: {} });
    expect(resolved(migration([remove], [k2]), 'k2', { take: 'migration' }).changes).toEqual([remove]);
    expect(resolved(migration([remove], [k2]), 'k2', { take: 'target' }).changes).toEqual([]);
  });

  it('offers only the choices that make sense', () => {
    expect(offeredChoices(k3)).toEqual(['target', 'drop']);
    expect(offeredChoices({ ...k3, kind: 'K4' })).toEqual(['target', 'drop']);
    expect(offeredChoices({ ...k3, change: { group: 0, list: 'delete', index: 0 } })).toEqual([
      'target',
      'migration',
      'drop',
    ]);
    expect(offeredChoices(block('x', { path: '', change: { group: 0, list: 'rename', index: 0 } }))).toEqual([
      'target',
      'drop',
    ]);
    expect(offeredChoices(K1)).toEqual(['target', 'migration', 'value', 'drop']);
    expect(offeredChoices({ ...K1, kind: 'K4' })).toEqual(['target', 'value', 'drop']);
    expect(offeredChoices({ ...K1, kind: 'K5' })).toEqual(['target', 'value', 'drop']);
  });
});

describe('resolve: refusals', () => {
  it('refuses an unknown id, a choice not offered, and a block whose location holds no change', () => {
    expect(resolveConflict(migration([UPDATE], [K1]), 'nope', { take: 'drop' })).toEqual({
      ok: false,
      template: 'unknown-id',
    });
    const k3 = block('j1', { kind: 'K3', path: '', change: { group: 0, list: 'new', index: 0 } });
    expect(resolveConflict(migration([UPDATE], [k3]), 'j1', { take: 'migration' })).toEqual({
      ok: false,
      template: 'not-applicable',
    });
    const deleted = { ...k3, kind: 'K2' as const, change: { group: 0, list: 'delete' as const, index: 0 } };
    expect(resolveConflict(migration([UPDATE], [deleted]), 'j1', { take: 'drop' })).toEqual({
      ok: false,
      template: 'unknown-id',
    });
    const far = { ...K1, change: { group: 5, list: 'update' as const, index: 0 } };
    expect(resolveConflict(migration([UPDATE], [far]), 'a1', { take: 'drop' })).toEqual({
      ok: false,
      template: 'unknown-id',
    });
    const none = { ...K1, change: { group: 0, list: 'add' as const, index: 3 } };
    expect(resolveConflict(migration([UPDATE], [none]), 'a1', { take: 'drop' })).toEqual({
      ok: false,
      template: 'unknown-id',
    });
    const { conflict: _none, ...clean } = migration([UPDATE], []);
    expect(resolveConflict(clean, 'a1', { take: 'drop' }).ok).toBe(false);
  });
});
