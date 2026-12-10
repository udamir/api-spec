import { describe, expect, it } from 'vite-plus/test';
import {
  GENERATED_HEADER,
  editYaml,
  hasHeader,
  stripHeader,
  withHeader,
  type EditResult,
} from '../../src/yaml/index.ts';

const MIGRATION = `# migrations/LB-1.yaml
migration: LB-1
tag: LB-1 # the ticket
title: Add a field
changes:
  # first group
  - file: schemas/A.yaml
    add:
      - { path: /properties/x, value: { type: string } } # new field
`;

function order(): Map<string, readonly string[]> {
  return new Map([['', ['a', 'b']]]);
}

/** A plan for a root sequence: its first map's keys reversed once the edit made it two items long. */
function rootListPlan(value: unknown): Map<string, readonly string[]> {
  return new Map([['/0', Array.isArray(value) && value.length === 2 ? ['b', 'a'] : []]]);
}

function text(result: EditResult): string {
  if (!result.ok) throw new Error(`edit failed: ${result.reason} at ${result.index}`);
  return result.text;
}

describe('editYaml', () => {
  it('sets, inserts and deletes while keeping comments, in canonical style', () => {
    const out = text(
      editYaml(MIGRATION, [
        { op: 'set', pointer: '/title', value: 'Add the x field' },
        { op: 'insert', pointer: '/base', value: 'abc123', before: 'changes' },
        { op: 'insert', pointer: '/changes/0/add/-', value: { path: '/properties/y', value: { type: 'integer' } } },
        { op: 'set', pointer: '/changes/0/add/0/value', value: { type: 'string', maxLength: 5 } },
        { op: 'set', pointer: '/changes/0/note', value: 'appended' },
      ]),
    );
    expect(out).toBe(`# migrations/LB-1.yaml
migration: LB-1
tag: LB-1 # the ticket
title: Add the x field
base: abc123
changes:
  # first group
  - file: schemas/A.yaml
    add:
      - path: /properties/x
        value:
          type: string
          maxLength: 5
        # new field
      - path: /properties/y
        value:
          type: integer
    note: appended
`);
  });

  it('deletes members and elements with their comments', () => {
    const out = text(
      editYaml(MIGRATION, [
        { op: 'delete', pointer: '/tag' },
        { op: 'delete', pointer: '/changes/0/add/0' },
      ]),
    );
    expect(out).not.toContain('the ticket');
    expect(out).not.toContain('new field');
    expect(out).toContain('add: []');
  });

  it('writes a value that holds one object twice without an alias', () => {
    const shared = { c: 1 };
    expect(text(editYaml('a: 1\n', [{ op: 'set', pointer: '/a', value: { p: shared, q: shared } }]))).toBe(
      'a:\n  p:\n    c: 1\n  q:\n    c: 1\n',
    );
  });

  it('orders the maps of a root that is no mapping by the plan of the edited value', () => {
    expect(
      text(
        editYaml('- a: 1 # one\n  b: { d: 1, c: 2 }\n', [{ op: 'insert', pointer: '/-', value: 'x' }], {
          order: rootListPlan,
        }),
      ),
    ).toBe('- b:\n    d: 1\n    c: 2\n  a: 1 # one\n- x\n');
  });

  it('inserts at an array index and replaces an element or the root', () => {
    expect(text(editYaml('l: [a, c]\n', [{ op: 'insert', pointer: '/l/1', value: 'b' }]))).toBe(
      'l:\n  - a\n  - b\n  - c\n',
    );
    expect(text(editYaml('l: [a, c] # keep\n', [{ op: 'set', pointer: '/l/1', value: 'z' }]))).toBe(
      'l:\n  - a\n  - z\n  # keep\n',
    );
    expect(text(editYaml('# lead\na: 1\n', [{ op: 'set', pointer: '', value: { b: 2 } }]))).toBe('b: 2\n');
    expect(text(editYaml('a: 1\n', [{ op: 'insert', pointer: '/z', value: 0, before: 'missing' }]))).toBe(
      'a: 1\nz: 0\n',
    );
    expect(text(editYaml('a: 1\n', [{ op: 'insert', pointer: '/b', value: 2 }]))).toBe('a: 1\nb: 2\n');
    expect(text(editYaml('', [{ op: 'set', pointer: '', value: { a: 1 } }]))).toBe('a: 1\n');
  });

  it('keeps the generated header as the first line', () => {
    const source = withHeader('b: 1\na: 2\n');
    const out = text(
      editYaml(source, [{ op: 'set', pointer: '/b', value: 3 }], { order: () => new Map([['', ['a', 'b']]]) }),
    );
    expect(out).toBe(`${GENERATED_HEADER}\na: 2\nb: 3\n`);
  });

  it('reorders maps by the plan, moving comments with their entries', () => {
    const source = 'z: 1 # zed\nm:\n  k: 1\n  j: 2\nl:\n  - q: 1\n    p: 2\na: 0\nu:\n  t: 1\n  s: 2\n';
    const plan = new Map<string, readonly string[]>([
      ['', ['a', 'm']],
      ['/m', ['j', 'k']],
      ['/l/0', ['p', 'q']],
    ]);
    const out = text(editYaml(source, [], { order: () => plan }));
    expect(out).toBe('a: 0\nm:\n  j: 2\n  k: 1\nz: 1 # zed\nl:\n  - p: 2\n    q: 1\nu:\n  t: 1\n  s: 2\n');
  });

  it('keeps a file comment first and handles roots that are not maps', () => {
    expect(text(editYaml('# file\nb: 1 # bee\na: 2\n', [], { order }))).toBe('# file\na: 2\nb: 1 # bee\n');
    expect(text(editYaml('- x\n', [], { order }))).toBe('- x\n');
    expect(text(editYaml('{}\n', [], { order }))).toBe('{}\n');
  });

  it('refuses edits whose preconditions fail, all or nothing', () => {
    const cases: [Parameters<typeof editYaml>[1][number], string][] = [
      [{ op: 'set', pointer: 'bad', value: 1 }, 'bad-pointer'],
      [{ op: 'insert', pointer: '/tag', value: 1 }, 'exists'],
      [{ op: 'delete', pointer: '/nope' }, 'missing'],
      [{ op: 'set', pointer: '/nope/x', value: 1 }, 'missing'],
      [{ op: 'set', pointer: '/tag/x', value: 1 }, 'not-container'],
      [{ op: 'set', pointer: '/tag/x/y', value: 1 }, 'missing'],
      [{ op: 'set', pointer: '/changes/x/y', value: 1 }, 'missing'],
      [{ op: 'insert', pointer: '', value: 1 }, 'not-container'],
      [{ op: 'set', pointer: '/changes/5', value: 1 }, 'missing'],
      [{ op: 'set', pointer: '/changes/x', value: 1 }, 'missing'],
      [{ op: 'insert', pointer: '/changes/9', value: 1 }, 'missing'],
      [{ op: 'insert', pointer: '/changes/x', value: 1 }, 'missing'],
      [{ op: 'delete', pointer: '/changes/3' }, 'missing'],
      [{ op: 'delete', pointer: '/changes/x' }, 'missing'],
    ];
    for (const [edit, reason] of cases) {
      expect(editYaml(MIGRATION, [{ op: 'set', pointer: '/title', value: 'x' }, edit])).toEqual({
        ok: false,
        index: 1,
        reason,
        findings: [],
      });
    }
  });

  it('refuses a text that does not parse strictly', () => {
    const result = editYaml('a: 1\na: 2\n', []);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.reason).toBe('parse');
    expect(!result.ok && result.findings[0]?.rule).toBe('IN-002');
  });
});

describe('header helpers', () => {
  it('detect, strip and add the exact header line', () => {
    expect(hasHeader(GENERATED_HEADER)).toBe(true);
    expect(hasHeader(`${GENERATED_HEADER} \na: 1`)).toBe(false);
    expect(stripHeader(`${GENERATED_HEADER}\na: 1\n`)).toBe('a: 1\n');
    expect(stripHeader('a: 1\n')).toBe('a: 1\n');
    expect(withHeader(withHeader('a: 1\n'))).toBe(`${GENERATED_HEADER}\na: 1\n`);
  });
});
