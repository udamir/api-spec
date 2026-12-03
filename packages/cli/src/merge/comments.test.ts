import { describe, expect, it } from 'vite-plus/test';
import { stringifyDocument } from '../yaml/index.ts';
import { NO_COMMENTS, commentedDocument } from './comments.ts';

describe('commentedDocument', () => {
  it('writes a node shared twice in the value as two copies, never an anchor and alias (code-008)', () => {
    const shared = { type: 'string' };
    const value = { 'v1.0': { properties: { a: shared, b: shared } } };
    const text = stringifyDocument(commentedDocument(value, 'schema-model', NO_COMMENTS), false);
    expect(text).not.toMatch(/[&*]a\d/);
    expect(text).toBe('v1.0:\n  properties:\n    a:\n      type: string\n    b:\n      type: string\n');
  });
});
