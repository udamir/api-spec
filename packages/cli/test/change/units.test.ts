/**
 * The small parts of the change module: values without version fragments, references re-pointed through moves, the
 * rebase state file, the target's events (moves, renames, endpoint moves) and migrations read from git, findings of
 * replay notes, and conflict ids.
 */
import { describe, expect, it } from 'vite-plus/test';
import { gitSandbox } from '../support/gitSandbox.ts';
import { DEFAULT_LAYOUT } from '../../src/layout/index.ts';
import { migrationText } from '../support/migrate.ts';
import { noteFindings } from '../../src/change/findings.ts';
import {
  causedBy,
  followFile,
  followPath,
  targetEvents,
  targetMigrations,
  type TargetMigration,
} from '../../src/change/events.ts';
import type { ChangeGroup } from '../../src/migrate/index.ts';
import { conflictId } from '../../src/change/ids.ts';
import { nodeOf, rebaseRefs, same, sameAuthored, withoutFragments } from '../../src/change/nodes.ts';
import { parseState, stateJson } from '../../src/change/state.ts';
import type { RebaseState, TargetEvent } from '../../src/change/types.ts';

/** `schemas/A.yaml` moved to `schemas/moved/A.yaml`. */
function follow(file: string): string {
  return file === 'schemas/A.yaml' ? 'schemas/moved/A.yaml' : file;
}

describe('nodes', () => {
  it('compares values without reference versions, and absent values only with absent ones', () => {
    expect(withoutFragments([{ $ref: './A.yaml#/v1.2/B' }, 1])).toEqual([{ $ref: './A.yaml#/B' }, 1]);
    expect(same({ $ref: './A.yaml#/v1.0' }, { $ref: './A.yaml#/v2.3' })).toBe(true);
    expect(same(undefined, undefined)).toBe(true);
    expect(same(undefined, 1)).toBe(false);
    expect(same(1, undefined)).toBe(false);
  });

  it('compares file contents without the root keys apply derives (merge-orders-03)', () => {
    const created = { summary: 'S', schema: { $ref: './A.yaml' } };
    const applied = { 'x-aspec-versions': { 'v1.0': 'TG-1' }, summary: 'S', schema: { $ref: './A.yaml#/v1.0' } };
    expect(sameAuthored(applied, created)).toBe(true);
    expect(sameAuthored({ migrations: [{ version: 'v1.0' }], type: 'string' }, { type: 'string' })).toBe(true);
    // a derived key below the root is content
    expect(sameAuthored({ a: { 'x-aspec-versions': {} } }, { a: {} })).toBe(false);
    expect(sameAuthored({ ...created, summary: 'T' }, created)).toBe(false);
    expect(sameAuthored('raw', 'raw')).toBe(true);
  });

  it('reads no node from a raw file or a missing one', () => {
    expect(nodeOf(undefined, '/a')).toBeUndefined();
    expect(nodeOf({ kind: 'unknown', content: null, raw: new Uint8Array() }, '')).toBeUndefined();
    expect(nodeOf({ kind: 'openapi', content: { a: 1 } }, '/a')).toBe(1);
    expect(nodeOf({ kind: 'openapi', content: { a: 1 } }, '/b')).toBeUndefined();
  });

  it('re-points references for a moved file and moved targets, keeping fragments and foreign references', () => {
    const value = {
      items: [
        { $ref: '../schemas/A.yaml#/Entry' },
        { $ref: 'https://example.com/x.yaml' },
        { $ref: '../schemas/B.yaml' },
      ],
    };
    expect(rebaseRefs(value, { from: 'api/x.yaml', to: 'api/x.yaml' }, follow)).toEqual({
      items: [
        { $ref: '../schemas/moved/A.yaml#/Entry' },
        { $ref: 'https://example.com/x.yaml' },
        { $ref: '../schemas/B.yaml' },
      ],
    });
    expect(rebaseRefs({ $ref: '../schemas/B.yaml' }, { from: 'api/x.yaml', to: 'api/deep/x.yaml' }, follow)).toEqual({
      $ref: '../../schemas/B.yaml',
    });
  });
});

const STATE: RebaseState = {
  phase: 'commit',
  migration: 'migrations/FE-1.yaml',
  target: { ref: 'main', commit: 'b'.repeat(40) },
  base: 'a'.repeat(40),
  head: 'c'.repeat(40),
  branch: 'refs/heads/feature',
  strategy: 'merge',
  saved: new Map([
    ['migrations/FE-1.yaml', new TextEncoder().encode('text')],
    ['.aspec/applied.json', null],
  ]),
  commit: 'd'.repeat(40),
};

describe('state', () => {
  it('round-trips the state file', () => {
    expect(parseState(stateJson(STATE))).toEqual(STATE);
    const { commit: _commit, ...conflicts } = { ...STATE, phase: 'conflicts' as const, strategy: 'rebase' as const };
    expect(parseState(stateJson(conflicts))).toEqual(conflicts);
  });

  it('refuses text that is not a state', () => {
    expect(parseState('not json')).toBeUndefined();
    expect(parseState('[1]')).toBeUndefined();
    expect(parseState('{"version":1}')).toBeUndefined();
    expect(parseState(`${'['.repeat(600)}${']'.repeat(600)}`)).toBeUndefined();
  });
});

/** A target migration with its tag. */
function MOVE(tag: string, changes: readonly ChangeGroup[]): TargetMigration {
  return { tag, migration: { migration: tag, tag, title: tag, changes } };
}

describe('events', () => {
  it('moves endpoints whose x-aspec-endpoint a group sets, but not new files, malformed routes or routes that stay', () => {
    const events = targetEvents(
      [
        MOVE('TG-1', [
          {
            file: 'api/orders/getOrder.yaml',
            update: [{ path: '/x-aspec-endpoint', value: 'GET /v2/orders/{orderId}' }],
          },
          { file: 'api/orders/listOrders.yaml', update: [{ path: '/x-aspec-endpoint', value: 'nonsense' }] },
          { file: 'api/orders/createOrder.yaml', add: [{ path: '/x-aspec-endpoint', value: 'POST /orders' }] },
          { file: 'schemas/Order.yaml', update: [{ path: '/x-aspec-endpoint', value: 'GET /x' }] },
          {
            file: 'api/orders/new.yaml',
            new: true,
            content: {},
            update: [{ path: '/x-aspec-endpoint', value: 'GET /y' }],
          },
          { file: 'api/odd', update: [{ path: '/x-aspec-endpoint', value: 'GET /z' }] },
        ]),
      ],
      DEFAULT_LAYOUT,
    );
    const moves = events.filter((event) => event.kind === 'move');
    expect(moves).toEqual([
      { kind: 'move', from: 'api/orders/getOrder.yaml', to: 'api/v2/orders/getOrder.yaml', tag: 'TG-1' },
    ]);
  });

  it('follows renames of a prefix only, and attributes a node to the last migration that touched it', () => {
    const events: TargetEvent[] = [
      { kind: 'touch', file: 'a.yaml', path: '/x', tag: 'TG-1' },
      { kind: 'key', file: 'a.yaml', path: '/properties/a/properties/b', to: 'c', tag: 'TG-1' },
      { kind: 'move', from: 'a.yaml', to: 'b.yaml', tag: 'TG-2' },
      { kind: 'touch', file: 'b.yaml', path: '', tag: 'TG-3' },
    ];
    expect(followPath(events, { file: 'a.yaml', path: '/properties/a' })).toEqual({
      file: 'b.yaml',
      path: '/properties/a',
      tags: ['TG-2'],
    });
    expect(followPath(events, { file: 'a.yaml', path: '/properties/a/properties/b/type' })).toEqual({
      file: 'b.yaml',
      path: '/properties/a/properties/c/type',
      tags: ['TG-1', 'TG-2'],
    });
    expect(followFile(events, 'other.yaml')).toBe('other.yaml');
    expect(causedBy(events, { file: 'b.yaml', path: '/x/y' })).toBe('TG-3');
    expect(causedBy(events.slice(0, 3), { file: 'b.yaml', path: '/x/y' })).toBe('TG-1');
    expect(causedBy(events.slice(0, 3), { file: 'b.yaml', path: '/z' })).toBeUndefined();
  });

  it('reads the migrations the target merged since the base, skipping missing and unparsable files', async () => {
    const repo = await gitSandbox();
    await repo.write({
      'migrations.yaml':
        'migrations:\n  - $ref: ./migrations/OLD-1.yaml\n  - $ref: ./migrations/TG-1.yaml\n  - $ref: ./migrations/TG-2.yaml\n  - $ref: ./migrations/TG-3.yaml\n',
      'migrations/TG-1.yaml': migrationText('TG-1', 'base', []),
      'migrations/TG-2.yaml': 'migration: [\n',
    });
    const commit = await repo.commit('target');
    const migrations = await targetMigrations(repo, { base: ['OLD-1'], target: commit });
    expect(migrations.map((item) => item.tag)).toEqual(['TG-1']);
  });
});

describe('findings and ids', () => {
  it('reports R2, R3 and R5 for review and counts R1 and R4 only', () => {
    const findings = noteFindings([
      { case: 'R1', file: 'a.yaml', path: '/a', list: 'add' },
      { case: 'R4', file: 'a.yaml', path: '/b', list: 'add' },
      {
        case: 'R2',
        file: 'b.yaml',
        path: '/c',
        list: 'update',
        from: { file: 'a.yaml', path: '/c' },
        targetMigration: 'TG-1',
      },
      { case: 'R3', file: 'a.yaml', path: '/d', list: 'remove' },
    ]);
    expect(findings.map((item) => [item.rule, item.message.template, item.actual])).toEqual([
      ['RB-002', 'R2', { list: 'update', from: { file: 'a.yaml', path: '/c' }, targetMigration: 'TG-1' }],
      ['RB-002', 'R3', { list: 'remove' }],
    ]);
  });

  it('makes 12-hex ids from kind, file and path', () => {
    const id = conflictId({ kind: 'K1', file: 'a.yaml', path: '/a' });
    expect(id).toMatch(/^[0-9a-f]{12}$/);
    expect(conflictId({ kind: 'K1', file: 'a.yaml', path: '/a' })).toBe(id);
    expect(conflictId({ kind: 'K2', file: 'a.yaml', path: '/a' })).not.toBe(id);
  });
});
