import { describe, expect, it } from 'vite-plus/test';
import { GENERATED_HEADER } from '../../src/yaml/index.ts';
import {
  appendInventory,
  diffEdits,
  inventoryJson,
  migrationJson,
  migrationPath,
  parseInventory,
  parseMigration,
  tagFindings,
  tagOfPath,
  tagProblem,
  writeInventory,
  writeMigration,
  type Migration,
} from '../../src/migrate/index.ts';

const BASE: Migration = {
  migration: 'LB-3101',
  tag: 'LB-3101',
  title: 'Streams can be enabled and disabled',
  base: '2b7e1c94d0a8f3e6b5c2a1d7e9f0b3c4a6d8e2f1',
  changes: [],
};

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);

describe('writeMigration', () => {
  it('writes a new migration in canonical form without the header', () => {
    expect(writeMigration(BASE)).toBe(
      'migration: LB-3101\ntag: LB-3101\ntitle: Streams can be enabled and disabled\nbase: 2b7e1c94d0a8f3e6b5c2a1d7e9f0b3c4a6d8e2f1\nchanges: []\n',
    );
  });

  it('round-trips every field through parseMigration', () => {
    const full: Migration = {
      ...BASE,
      changes: [
        {
          file: 'schemas/A.yaml',
          rename: [{ path: '/properties/a', to: 'b', note: 'n' }],
          remove: [{ path: '/x' }],
          update: [{ path: '/y', value: 1 }],
          add: [{ path: '/required/-', value: 'b' }],
          note: 'g',
        },
        { file: 'schemas/B.yaml', new: true, from: 'schemas/A.yaml' },
        { file: 'schemas/C.yaml', new: true, content: { type: 'string' } },
        { file: 'schemas/D.yaml', delete: true },
      ],
      conflict: [
        {
          id: 'k1',
          kind: 'K1',
          file: 'schemas/A.yaml',
          path: '/y',
          change: { group: 0, list: 'update', index: 0 },
          base: 0,
          target: 2,
          migration: 1,
          targetMigration: 'LB-1',
          endpoints: ['GET /a'],
          note: 'n',
        },
      ],
      resolutions: [
        {
          id: 'k0',
          kind: 'K2',
          file: 'schemas/A.yaml',
          path: '/x',
          take: 'value',
          value: null,
          targetMigration: 'LB-0',
          note: 'n',
        },
      ],
    };
    const text = writeMigration(full);
    expect(parseMigration(text).migration).toEqual(full);
    expect(writeMigration(full, text)).toBe(text);
  });

  it('edits an existing file in place and keeps its comments', () => {
    const previous = [
      '# Ticket LB-3101: enable streams',
      'migration: LB-3101',
      'tag: LB-3101',
      'title: Old title # to be reworded',
      'changes:',
      '  # the base schema',
      '  - file: schemas/Stream.yaml',
      '    add:',
      '      - path: /properties/enabled # the new flag',
      '        value: { type: boolean }',
      '  - file: schemas/Gone.yaml',
      '    delete: true',
      '',
    ].join('\n');
    const next: Migration = {
      ...BASE,
      title: 'New title',
      changes: [
        {
          file: 'schemas/Stream.yaml',
          add: [
            { path: '/properties/enabled', value: { type: 'boolean' } },
            { path: '/required/-', value: 'enabled' },
          ],
        },
      ],
    };
    const text = writeMigration(next, previous);
    expect(text).toContain('# Ticket LB-3101: enable streams');
    expect(text).toContain('# the base schema');
    expect(text).toContain('# the new flag');
    expect(text).not.toContain('Gone');
    expect(text.indexOf('base:')).toBeLessThan(text.indexOf('changes:'));
    expect(parseMigration(text).migration).toEqual(next);
    expect(writeMigration(BASE, 'a: [')).toBe(writeMigration(BASE));
  });

  it('computes minimal edits', () => {
    expect(diffEdits({ a: 1, b: [1, 2, 3] }, { a: 1, b: [1, 4], c: 2 })).toEqual([
      { op: 'set', pointer: '/b/1', value: 4 },
      { op: 'delete', pointer: '/b/2' },
      { op: 'insert', pointer: '/c', value: 2 },
    ]);
    expect(diffEdits({ a: 1 }, {})).toEqual([{ op: 'delete', pointer: '/a' }]);
    expect(diffEdits([1], [1, 2])).toEqual([{ op: 'insert', pointer: '/-', value: 2 }]);
    expect(diffEdits('a', ['a'])).toEqual([{ op: 'set', pointer: '', value: ['a'] }]);
    expect(diffEdits({ a: 1, b: 2 }, { b: 2, a: 1 })).toEqual([]);
    expect(migrationJson(BASE)).toEqual({ ...BASE });
  });
});

describe('inventory', () => {
  it('reads, appends and writes migrations.yaml', () => {
    const text = writeInventory(['LB-3001', 'LB-3002']);
    expect(text).toBe(
      `${GENERATED_HEADER}\nmigrations:\n  - $ref: ./migrations/LB-3001.yaml\n  - $ref: ./migrations/LB-3002.yaml\n`,
    );
    expect(parseInventory(encode(text))).toEqual({ tags: ['LB-3001', 'LB-3002'], findings: [] });
    expect(appendInventory(['A'], 'B')).toEqual(['A', 'B']);
    expect(appendInventory(['A'], 'A')).toEqual(['A']);
    expect(inventoryJson([])).toEqual({ migrations: [] });
    expect(migrationPath('LB-1')).toBe('migrations/LB-1.yaml');
    expect(tagOfPath('migrations/LB-1.yaml')).toBe('LB-1');
    expect(tagOfPath('schemas/LB-1.yaml')).toBeUndefined();
  });

  it('reports malformed entries as RV-005', () => {
    const parsed = parseInventory(encode('migrations:\n  - $ref: ./migrations/A.yaml\n  - $ref: other.yaml\n  - x\n'));
    expect(parsed.tags).toEqual(['A']);
    expect(parsed.findings.map((finding) => [finding.rule, finding.location.pointer])).toEqual([
      ['RV-005', '/migrations/1'],
      ['RV-005', '/migrations/2'],
    ]);
    expect(parseInventory(encode('other: 1\n')).findings[0]?.location.pointer).toBe('/migrations');
    expect(parseInventory(encode('- 1\n')).findings[0]?.location.pointer).toBe('');
    expect(parseInventory(encode('a: [')).findings[0]?.rule).toBe('IN-001');
  });
});

describe('tags (RV-004)', () => {
  const pattern = '^[A-Z][A-Z0-9]+-\\d+$';

  it('checks the pattern, the reserved tag, the file name and the migration field', () => {
    expect(tagProblem('LB-1', pattern)).toBeUndefined();
    expect(tagProblem('lb-1', pattern)).toBe('tag-pattern');
    expect(tagProblem('BASELINE', '.*')).toBe('baseline-reserved');
    expect(tagProblem('LB-1', '(')).toBe('invalid-pattern');
    expect(
      tagFindings({ migration: 'LB-1', tag: 'LB-1' }, { tagPattern: pattern, file: 'migrations/LB-1.yaml' }),
    ).toEqual([]);
    expect(
      tagFindings({ migration: 'LB-2', tag: 'lb-1' }, { tagPattern: pattern, file: 'migrations/LB-1.yaml' }).map(
        (finding) => [finding.message.template, finding.location.pointer, finding.actual],
      ),
    ).toEqual([
      ['tag-pattern', '/tag', 'lb-1'],
      ['tag-file-name', '/tag', 'lb-1'],
      ['tag-field', '/migration', 'lb-1'],
    ]);
    expect(tagFindings({ migration: 'LB-1', tag: 'LB-1' }, { tagPattern: pattern })).toEqual([]);
    expect(tagFindings({ migration: 'LB-1', tag: 'LB-1' }, { tagPattern: pattern, file: 'other/LB-2.yaml' })).toEqual(
      [],
    );
  });
});
