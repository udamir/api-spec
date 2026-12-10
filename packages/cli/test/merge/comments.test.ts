import { describe, expect, it } from 'vite-plus/test';
import { serializeYaml } from '../../src/yaml/index.ts';
import { NO_COMMENTS, placedComments, readComments } from '../../src/merge/comments.ts';

describe('placedComments', () => {
  it('writes a node shared twice in the value as two copies, never an anchor and alias (code-008)', () => {
    const shared = { type: 'string' };
    const value = { 'v1.0': { properties: { a: shared, b: shared } } };
    const text = serializeYaml(value, { comments: placedComments(value, 'schema-model', NO_COMMENTS) });
    expect(text).not.toMatch(/[&*]a\d/);
    expect(text).toBe('v1.0:\n  properties:\n    a:\n      type: string\n    b:\n      type: string\n');
  });

  it('places comments read by identity path back at their data paths, visiting only commented nodes', () => {
    const text = '# doc\n\nv1.0:\n  # props\n  properties:\n    a:\n      type: string # a type\n';
    const value = { 'v1.0': { properties: { a: { type: 'string' } } } };
    const comments = readComments(text, value, 'schema-model');
    expect([...comments]).toEqual([
      ['', { before: ' doc' }],
      ['/{version}/properties', { before: ' props' }],
      ['/{version}/properties/a/type', { after: ' a type' }],
    ]);
    expect(serializeYaml(value, { comments: placedComments(value, 'schema-model', comments) })).toBe(text);
  });

  it('maps comments of array elements by their identity, and drops comments of nodes the value does not have', () => {
    const value = { tags: [{ name: 'b' }, { name: 'a' }] };
    const comments = readComments('tags:\n  - name: b\n  # second\n  - name: a # a\n', value, 'openapi');
    const paths = [...comments.keys()];
    expect(paths).toHaveLength(2);
    expect(placedComments(value, 'openapi', comments)).toEqual([
      { path: ['tags', 1], placement: 'before', text: ' second' },
      { path: ['tags', 1, 'name'], placement: 'after', text: ' a' },
    ]);
    expect(placedComments({ tags: [] }, 'openapi', comments)).toEqual([]);
    expect(placedComments('x', 'openapi', comments)).toEqual([]);
  });
});
