/** Edge cases of the file merge: kinds, comments, versions and orders that the main suite does not reach. */
import { describe, expect, it } from 'vite-plus/test';
import { order } from '../../src/normalize/index.ts';
import type { Json } from '../../src/util/index.ts';
import { serializeYaml } from '../../src/yaml/index.ts';
import { mergeFile, type FileMergeResult } from '../../src/merge/file.ts';
import { detectKind } from '../../src/merge/kind.ts';

type Merged = Extract<FileMergeResult, { status: 'merged' }>;

function run(base: string, current: string, incoming: string, path = 'x.yaml'): Merged {
  const result = mergeFile({ base, current, incoming, path });
  if (result.status !== 'merged') throw new Error(result.reason);
  return result;
}

function model(content: Json, version = 'v1.0'): string {
  return serializeYaml(order({ [version]: content, migrations: { 'v1.0': { tag: 'BASELINE' } } }, 'schema-model'), {
    header: true,
  });
}

describe('kinds', () => {
  it('detects kinds by path and by content', () => {
    expect(detectKind('./aspec.yaml', [])).toEqual({ root: 'manifest', generated: false });
    expect(detectKind('migrations\\LB-1.yaml', [{}])).toEqual({ root: 'migration', generated: false });
    expect(detectKind('migrations/notes.txt', [{ a: 1 }])).toEqual({ root: 'plain', generated: false });
    expect(detectKind('x.yaml', [undefined, null])).toEqual({ root: 'plain', generated: false });
    expect(detectKind('examples/Err.yaml', [{ 'v1.0': { NotFound: { value: 1 } }, migrations: {} }]).root).toBe(
      'example-model',
    );
    expect(detectKind('types/Id.yaml', [{ type: 'string' }]).root).toBe('schema');
    expect(detectKind('other/api/x.yaml', [{ 'x-aspec-webhook': 'POST created' }]).root).toBe('endpoint');
  });

  it('merges all-empty sides to an empty file', () => {
    expect(run('', '', '').text).toBe('');
  });

  it('does not slot versions when a side is not a model file', () => {
    const result = run(
      model({ type: 'string' }),
      model({ type: 'string', format: 'uuid' }),
      'type: string\n',
      'schemas/Id.yaml',
    );
    expect(result.conflicts.map((conflict) => [conflict.rule, conflict.path])).toEqual([['MG-002', '/{version}']]);
    expect(result.version).toBeUndefined();
  });

  it('takes a version move made only by incoming', () => {
    const moved = model({ type: 'string', minLength: 1 }, 'v1.1');
    const result = run(
      model({ type: 'string' }),
      model({ type: 'string', description: 'Id' }),
      moved,
      'schemas/Id.yaml',
    );
    expect(result.version).toBe('v1.1');
    expect(result.text).toContain('v1.1:\n  description: Id\n  type: string\n  minLength: 1\n');
  });
});

describe('comments', () => {
  it('keeps comments of a scalar document (the writer sets the document comments apart by an empty line)', () => {
    expect(run('# a\nhello\n', '# a\nhello\n', '# a\nhello\n').text).toBe('# a\n\nhello\n');
    expect(run('# a\nhello\n', '# b\nhello\n', '# a\nhello # c\n').text).toBe('# b\n\nhello\n\n# c\n');
    expect(run('# a\n\nhello\n', '# a\n\nhello\n', '# a\n\nhello\n').text).toBe('# a\n\nhello\n');
  });

  it('keeps a document holding only a comment', () => {
    expect(run('# a\n', '# b\n', '# a\n').text).toBe('# b\n\nnull\n');
  });

  it('drops every comment when the result is empty', () => {
    expect(run('a: 1 # c\n', '', 'a: 1 # c\n').text).toBe('');
  });

  it('keeps key comments (the writer puts them on the rows below the key)', () => {
    const text = 'a: # key\n  b: 1\nc: # scalar\n  2\n';
    const result = run(text, text.replace('b: 1', 'b: 2'), text);
    expect(result.text).toBe('a:\n  # key\n  b: 2\nc:\n  # scalar\n  2\n');
  });
});

function endpoint(names: readonly string[]): string {
  const parameters = names.map((name) => ({ name, in: 'query' }));
  return serializeYaml(order({ 'x-aspec-endpoint': 'GET /a', parameters }, 'endpoint'), { header: true });
}

describe('orders', () => {
  it('keeps current order when both sides reorder parameters or loose keys differently', () => {
    const result = run(
      endpoint(['a', 'b', 'c']),
      endpoint(['b', 'a', 'c']),
      endpoint(['a', 'c', 'b']),
      'api/a/getA.yaml',
    );
    expect(result.clean).toBe(true);
    expect(result.text).toBe(endpoint(['b', 'a', 'c']));
    expect(run('a: 1\nb: 1\nc: 1\n', 'b: 1\na: 1\nc: 1\n', 'a: 1\nc: 1\nb: 1\n').text).toBe('b: 1\na: 1\nc: 1\n');
  });

  it('writes one region per separate conflict', () => {
    const result = run('a: 1\nx: 0\nb: 1\n', 'a: 2\nx: 0\nb: 2\n', 'a: 3\nx: 0\nb: 3\n');
    expect(result.conflicts.map((conflict) => conflict.lines)).toEqual([
      { start: 1, end: 7 },
      { start: 9, end: 15 },
    ]);
  });
});
