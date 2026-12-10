import { describe, expect, it } from 'vite-plus/test';
import { compileJsonSchema, type Json } from '../../src/util/index.ts';
import {
  MIGRATION_SCHEMA,
  migrationFinding,
  parseMigration,
  parseMigrationValue,
  versionFragments,
  type ChangeGroup,
} from '../../src/migrate/index.ts';

const CONFLICTED_MIGRATION = `# migrations/LB-3004.yaml
migration: LB-3004
tag: LB-3004
title: "Creating a core symbol requires an ISIN (breaking: new v2 create endpoint, v1 unchanged and deprecated)"
base: 9c41f0e2d7a3b5c8e1f4a6d9b2c7e0f3a5d8b1c4     # target commit
changes:
  - file: schemas/CoreSymbol/CoreSymbol.yaml
    add:
      - { path: /properties/isin, value: { type: string, pattern: "^[A-Z]{2}[A-Z0-9]{9}[0-9]$", description: ISIN, ISO 6166 } }
  - file: schemas/CoreSymbol/read.yaml
    add:
      - { path: /required/-, value: isin }
  - file: api/core/symbols/postApiV1CoreSymbols.yaml          # v1 keeps its contract
    add:
      - { path: /requestBody/content/application~1json/schema/properties/isin, value: false }
      - { path: /deprecated, value: true }
  - file: api/core/symbols/postApiV2CoreSymbols.yaml          # the new endpoint version
    new: true
    from: api/core/symbols/postApiV1CoreSymbols.yaml
    update:
      - { path: /x-aspec-endpoint, value: POST /api/v2/core/symbols }
    remove:
      - { path: /requestBody/content/application~1json/schema/properties/isin }
    add:
      - { path: /requestBody/content/application~1json/schema/required/-, value: isin }
  - file: schemas/Old.yaml
    delete: true
  - file: schemas/Stream/summary.yaml
    new: true
    content: { $ref: ../Stream.yaml, required: [id] }
    note: a new view
  - file: api/streams/getStream.yaml
    rename:
      - { path: "", to: api/streams/v2/getStream.yaml }
      - { path: "/parameters/[in=query,name=limit]/description", to: summary }
conflict:
  - id: k1a2b3c4
    kind: K1
    file: schemas/CoreSymbol/CoreSymbol.yaml
    path: /properties/name/maxLength
    change: { group: 0, list: add, index: 0 }
    base: 32
    target: 48
    migration: 64
    targetMigration: LB-3002
    endpoints: [GET /api/v1/core/symbols]
resolutions:
  - { id: k9, kind: K2, file: schemas/A.yaml, path: /x, take: value, value: 1, targetMigration: LB-1, note: kept }
  - { id: k8, kind: K1, file: schemas/A.yaml, path: /y, take: target }
`;

const validator = compileJsonSchema(MIGRATION_SCHEMA);

function problems(value: Json): readonly (readonly [string, string])[] {
  return parseMigrationValue(value).problems.map((problem) => [problem.pointer, problem.code] as const);
}

const migration = (changes: Json, extra: Record<string, Json> = {}): Json => ({
  migration: 'LB-1',
  tag: 'LB-1',
  title: 'T',
  changes,
  ...extra,
});

describe('parseMigration', () => {
  it('reads an example with conflicts and resolutions', () => {
    const parsed = parseMigration(CONFLICTED_MIGRATION, { file: 'migrations/LB-3004.yaml' });
    expect(parsed.findings).toEqual([]);
    expect(parsed.migration).toMatchObject({
      migration: 'LB-3004',
      tag: 'LB-3004',
      base: '9c41f0e2d7a3b5c8e1f4a6d9b2c7e0f3a5d8b1c4',
      conflict: [
        {
          id: 'k1a2b3c4',
          kind: 'K1',
          change: { group: 0, list: 'add', index: 0 },
          base: 32,
          target: 48,
          migration: 64,
        },
      ],
      resolutions: [
        { id: 'k9', take: 'value', value: 1, targetMigration: 'LB-1', note: 'kept' },
        { id: 'k8', take: 'target' },
      ],
    });
    const groups = parsed.migration?.changes ?? [];
    expect(groups.map((group) => group.file)).toHaveLength(7);
    expect(groups[3]).toMatchObject({
      new: true,
      from: 'api/core/symbols/postApiV1CoreSymbols.yaml',
      update: [{ path: '/x-aspec-endpoint' }],
    });
    expect(groups[4]).toEqual({ file: 'schemas/Old.yaml', delete: true });
    expect(groups[5]).toEqual({
      file: 'schemas/Stream/summary.yaml',
      new: true,
      content: { $ref: '../Stream.yaml', required: ['id'] },
      note: 'a new view',
    });
    expect(validator(parsed.value)).toEqual([]);
  });

  it('passes YAML findings through', () => {
    expect(parseMigration('a: [').findings[0]?.rule).toBe('IN-001');
    expect(parseMigration(new TextEncoder().encode('migration: x\nmigration: y\n')).findings[0]?.rule).toBe('IN-002');
  });

  it('locates RV-013 findings', () => {
    const parsed = parseMigration('migration: LB-1\ntag: LB-1\ntitle: T\nchanges:\n  - file: /abs\n', {
      file: 'migrations/LB-1.yaml',
    });
    expect(parsed.migration).toBeUndefined();
    expect(parsed.findings[0]).toMatchObject({
      rule: 'RV-013',
      message: { template: 'bad-file' },
      location: { file: 'migrations/LB-1.yaml', pointer: '/changes/0/file', range: { startLine: 5 } },
    });
    expect(
      migrationFinding({ pointer: '/x', code: 'history-sequence' }, { file: undefined, ranges: new Map() }),
    ).toMatchObject({
      message: { template: 'schema' },
    });
  });
});

describe('RV-013 structure', () => {
  it('checks the top level', () => {
    expect(problems('x')).toEqual([['', 'not-object']]);
    expect(problems({ migration: '', tag: 1, base: 2, extra: true, changes: 'x' })).toEqual([
      ['/base', 'bad-type'],
      ['/changes', 'not-list'],
      ['/extra', 'unknown-field'],
      ['/migration', 'bad-type'],
      ['/tag', 'bad-type'],
      ['/title', 'missing-field'],
    ]);
    expect(problems({ migration: 'a', tag: 'a', title: 't' })).toEqual([['/changes', 'missing-field']]);
  });

  it('checks group shapes', () => {
    expect(
      problems(
        migration([
          'x',
          { add: [] },
          { file: 'a.yaml', new: true, delete: true },
          { file: 'a.yaml', delete: true, add: [{ path: '/a', value: 1 }] },
          { file: 'a.yaml', new: true },
          { file: 'a.yaml', new: true, content: {}, from: 'b.yaml' },
          { file: 'a.yaml', content: {} },
          { file: 'a.yaml', new: 'yes', delete: 1, note: 2, extra: 3, from: '../x' },
          { file: 3, from: 4 },
          { file: 'migrations/LB-2.yaml' },
          { file: 'migrations.yaml' },
        ]),
      ),
    ).toEqual([
      ['/changes/0', 'not-object'],
      ['/changes/1/file', 'missing-field'],
      ['/changes/10/file', 'bad-file'],
      ['/changes/2', 'new-with-delete'],
      ['/changes/2', 'new-without-source'],
      ['/changes/3', 'delete-with-lists'],
      ['/changes/4', 'new-without-source'],
      ['/changes/5', 'new-without-source'],
      ['/changes/6', 'content-without-new'],
      ['/changes/7', 'content-without-new'],
      ['/changes/7/delete', 'bad-type'],
      ['/changes/7/extra', 'unknown-field'],
      ['/changes/7/from', 'bad-file'],
      ['/changes/7/new', 'bad-type'],
      ['/changes/7/note', 'bad-type'],
      ['/changes/8', 'content-without-new'],
      ['/changes/8/file', 'bad-type'],
      ['/changes/8/from', 'bad-type'],
      ['/changes/9/file', 'bad-file'],
    ]);
  });

  it('checks change items, root changes and nodes in two lists', () => {
    expect(
      problems(
        migration([
          {
            file: 'a.yaml',
            rename: [
              { path: '', to: '/abs' },
              { path: '/a', to: '' },
              { path: '/b', to: 'c' },
            ],
            remove: [{ path: '' }, { path: '/b' }, { path: '/p/[bad' }, { path: '/q/[x=1]' }],
            update: [
              { path: '', value: 1 },
              { path: '/b', value: 2 },
            ],
            add: [{ path: 'nope', value: 1 }, { path: '/d' }],
          },
        ]),
      ),
    ).toEqual([
      ['/changes/0/add/0/path', 'bad-path'],
      ['/changes/0/add/1/value', 'missing-field'],
      ['/changes/0/remove/0', 'root-change'],
      ['/changes/0/remove/0', 'two-lists'],
      ['/changes/0/remove/1', 'two-lists'],
      ['/changes/0/remove/2/path', 'bad-path'],
      ['/changes/0/rename/0/to', 'bad-file'],
      ['/changes/0/rename/1/to', 'bad-file'],
      ['/changes/0/update/0', 'root-change'],
      ['/changes/0/update/0', 'two-lists'],
      ['/changes/0/update/1', 'two-lists'],
    ]);
  });

  it('refuses derived values', () => {
    expect(
      problems(
        migration([
          {
            file: 'api/a/x.yaml',
            update: [
              { path: '/x-aspec-versions/v1.1', value: 'LB-1' },
              { path: '/schema', value: { $ref: '../../schemas/A.yaml#/v1.0' } },
            ],
            add: [
              { path: '/x-aspec-superseded-by', value: 'GET /v2' },
              { path: '/r', value: [{ items: { $ref: 'b.yaml#/v2.1/E' } }] },
            ],
          },
          {
            file: 'openapi.yaml',
            add: [
              { path: '/paths/~1x', value: {} },
              { path: '/info/x-note', value: 1 },
            ],
          },
          {
            file: 'api/b/y.yaml',
            new: true,
            content: { 'x-aspec-versions': { 'v1.0': 'LB-1' }, schema: { $ref: './s.yaml#/v1.0' } },
          },
          { file: 'schemas/C.yaml', update: [{ path: '/a', value: { $ref: './D.yaml#/Named' } }] },
        ]),
      ),
    ).toEqual([
      ['/changes/0/add/0/path', 'derived-value'],
      ['/changes/0/add/1/value/0/items/$ref', 'version-fragment'],
      ['/changes/0/update/0/path', 'derived-value'],
      ['/changes/0/update/1/value/$ref', 'version-fragment'],
      ['/changes/1/add/0/path', 'derived-value'],
      ['/changes/2/content/schema/$ref', 'version-fragment'],
      ['/changes/2/content/x-aspec-versions', 'derived-value'],
    ]);
    expect(versionFragments('x', '')).toEqual([]);
  });

  it('runs the tree-aware derived-value hook on every group', () => {
    const groups: ChangeGroup[] = [];
    const result = parseMigrationValue(migration([{ file: 'a.yaml' }, { file: 'b.yaml' }]), (group, index) => {
      groups.push(group);
      return index === 1 ? [{ pointer: '/changes/1', code: 'derived-value' }] : [];
    });
    expect(groups.map((group) => group.file)).toEqual(['a.yaml', 'b.yaml']);
    expect(result.problems).toEqual([{ pointer: '/changes/1', code: 'derived-value' }]);
  });

  it('checks conflict blocks and resolutions', () => {
    const conflict = {
      id: 'k',
      kind: 'K1',
      file: 'a.yaml',
      path: '/a',
      change: { group: 0, list: 'update', index: 0 },
    };
    expect(
      problems(
        migration([], {
          conflict: [
            conflict,
            conflict,
            { ...conflict, id: 'k2', kind: 'K9' },
            { ...conflict, id: 'k3', change: { group: -1, list: 'add', index: 0 } },
            { ...conflict, id: 'k4', change: { group: 0, list: 'move', index: 0 } },
            { ...conflict, id: 'k5', change: 'x' },
            { ...conflict, id: 'k6', endpoints: [1] },
            { ...conflict, id: 'k7', targetMigration: 1 },
            { ...conflict, id: 'k8', note: 1 },
            { ...conflict, id: 'k9', extra: 1 },
            { ...conflict, id: 'k10', path: 'bad' },
            { ...conflict, id: 'k11', change: { group: 0, list: 'new', index: 0 }, endpoints: ['GET /a'], note: 'n' },
            'x',
          ],
          resolutions: [
            { id: 'r', kind: 'K1', file: 'a.yaml', path: '/a', take: 'value' },
            { id: 'r2', kind: 'K1', file: 'a.yaml', path: '/a', take: 'target', value: 1 },
            { id: 'r3', kind: 'K1', file: 'a.yaml', path: '/a', take: 'other' },
            { id: 'r4', kind: 'K1', file: 'a.yaml', path: '/a', take: 'migration', targetMigration: 2 },
            { id: 'r5', kind: 'K1', file: 'a.yaml', path: '/a', take: 'migration', note: 2 },
            { id: 'r6', kind: 'K1', file: 'a.yaml', path: '/a', take: 'migration', extra: 1 },
            { id: '', kind: 'K1', file: 'a.yaml', path: '/a', take: 'migration' },
          ],
        }),
      ),
    ).toEqual([
      ['/conflict/1', 'duplicate-id'],
      ['/conflict/10', 'bad-conflict'],
      ['/conflict/12', 'bad-conflict'],
      ['/conflict/2', 'bad-conflict'],
      ['/conflict/3', 'bad-conflict'],
      ['/conflict/4', 'bad-conflict'],
      ['/conflict/5', 'bad-conflict'],
      ['/conflict/6', 'bad-conflict'],
      ['/conflict/7', 'bad-conflict'],
      ['/conflict/8', 'bad-conflict'],
      ['/conflict/9', 'bad-conflict'],
      ['/resolutions/0', 'bad-resolution'],
      ['/resolutions/1', 'bad-resolution'],
      ['/resolutions/2', 'bad-resolution'],
      ['/resolutions/3', 'bad-resolution'],
      ['/resolutions/4', 'bad-resolution'],
      ['/resolutions/5', 'bad-resolution'],
      ['/resolutions/6', 'bad-resolution'],
    ]);
    expect(problems(migration([], { conflict: 'x', resolutions: {} }))).toEqual([
      ['/conflict', 'not-list'],
      ['/resolutions', 'not-list'],
    ]);
  });

  it('agrees with the shipped JSON Schema on what is malformed', () => {
    const samples: Json[] = [
      migration([]),
      migration([{ file: 'a.yaml', add: [{ path: '/a', value: 1 }] }]),
      migration([{ file: 'a.yaml', remove: [{ path: '/a', value: 1 }] }]),
      migration([{ file: 'a.yaml', new: 'yes' }]),
      migration([{ add: [] }]),
      migration([], { base: 1 }),
      migration([], { extra: 1 }),
      migration([], { resolutions: [{ id: 'r', kind: 'K1', file: 'a.yaml', path: '/a', take: 'target' }] }),
      migration([], {
        conflict: [{ id: 'k', kind: 'K6', file: 'a.yaml', path: '/a', change: { group: 0, list: 'add', index: 0 } }],
      }),
    ];
    for (const sample of samples)
      expect(validator(sample).length === 0, JSON.stringify(sample)).toBe(problems(sample).length === 0);
  });
});
