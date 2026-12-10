/**
 * The whole-document merge falls back on a stack overflow or too many issues and rethrows anything else (the library is
 * spied on so a failure can be injected deterministically).
 */
import * as allofMerge from 'allof-merge';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { mergeDocument } from '../../src/compose/index.ts';
import { wholeMerge } from '../../src/compose/merge.ts';

vi.mock('allof-merge', { spy: true });

const DOC = {
  openapi: '3.1.0',
  info: { title: 't', version: '1' },
  paths: {},
  components: { schemas: { Bad: { allOf: [{ type: 'string' }, { type: 'integer' }] } } },
};

describe('wholeMerge', () => {
  afterEach(() => {
    vi.mocked(allofMerge.mergeWithIssues).mockRestore();
  });

  it('merges within its bounds, and gives up beyond the issue limit', () => {
    expect(wholeMerge(DOC)?.issues.map(({ issue }) => issue.code)).toEqual(['unsatisfiable']);
    expect(wholeMerge(DOC, 0)).toBeUndefined();
  });

  it('gives up on a stack overflow (the bounded merge takes over) and rethrows any other failure', () => {
    vi.mocked(allofMerge.mergeWithIssues).mockImplementationOnce(() => {
      throw new RangeError('Maximum call stack size exceeded');
    });
    expect(wholeMerge(DOC)).toBeUndefined();
    vi.mocked(allofMerge.mergeWithIssues).mockImplementationOnce(() => {
      throw new RangeError('Maximum call stack size exceeded');
    });
    expect(mergeDocument(DOC).issues.map((issue) => issue.code)).toEqual(['unsatisfiable']);
    vi.mocked(allofMerge.mergeWithIssues).mockImplementationOnce(() => {
      throw new TypeError('defect');
    });
    expect(() => wholeMerge(DOC)).toThrow('defect');
  });
});
