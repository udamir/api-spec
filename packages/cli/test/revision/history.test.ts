import { describe, expect, it } from 'vite-plus/test';
import {
  BASELINE_TAG,
  baselineEntry,
  changeListsJson,
  historyJson,
  isEmptyLists,
  latestVersion,
  parseChangeLists,
  parseHistory,
  parseHistoryEntry,
} from '../../src/revision/index.ts';

describe('parseChangeLists', () => {
  it('reads the four lists', () => {
    const { lists, problems } = parseChangeLists(
      {
        rename: [{ path: '/properties/a', to: 'b', note: 'n' }],
        remove: [{ path: '/x' }],
        update: [{ path: '/y', value: null }],
        add: [{ path: '/required/-', value: 'b' }],
      },
      '/changes/0',
    );
    expect(problems).toEqual([]);
    expect(lists).toEqual({
      rename: [{ path: '/properties/a', to: 'b', note: 'n' }],
      remove: [{ path: '/x' }],
      update: [{ path: '/y', value: null }],
      add: [{ path: '/required/-', value: 'b' }],
    });
    expect(changeListsJson(lists)).toEqual({
      rename: [{ path: '/properties/a', to: 'b', note: 'n' }],
      remove: [{ path: '/x' }],
      update: [{ path: '/y', value: null }],
      add: [{ path: '/required/-', value: 'b' }],
    });
    expect(isEmptyLists(lists)).toBe(false);
    expect(isEmptyLists({ add: [] })).toBe(true);
    expect(changeListsJson({ add: [] })).toEqual({});
  });

  it('reports every structure problem with its pointer', () => {
    const { lists, problems } = parseChangeLists(
      {
        rename: [{ path: '/a' }, { path: '/b', to: 1 }],
        remove: [{ path: 'x' }, 'scalar', { path: 1 }, { path: '/c', value: 1, note: 2 }],
        update: [{ path: '/d' }],
        add: { path: '/e' },
      },
      '',
    );
    expect(lists).toEqual({ rename: [], remove: [], update: [] });
    expect(problems).toEqual([
      { pointer: '/rename/0/to', code: 'missing-field' },
      { pointer: '/rename/1/to', code: 'bad-type' },
      { pointer: '/remove/0/path', code: 'bad-path' },
      { pointer: '/remove/1', code: 'not-object' },
      { pointer: '/remove/2/path', code: 'bad-type' },
      { pointer: '/remove/3/value', code: 'unknown-field' },
      { pointer: '/remove/3/note', code: 'bad-type' },
      { pointer: '/update/0/value', code: 'missing-field' },
      { pointer: '/add', code: 'not-list' },
    ]);
    expect(parseChangeLists({ remove: [{}] }, '').problems).toEqual([
      { pointer: '/remove/0/path', code: 'missing-field' },
    ]);
  });
});

describe('history', () => {
  it('parses entries in version order', () => {
    const { history, problems } = parseHistory(
      {
        'v1.1': { tag: 'LB-1', file: 'schemas/A.yaml', add: [{ path: '/properties/x', value: { type: 'string' } }] },
        'v1.0': { tag: BASELINE_TAG, note: 'Import' },
        'v2.0': { tag: 'LB-2', file: 'schemas/A.yaml', new: true, from: 'schemas/B.yaml' },
      },
      '/migrations',
    );
    expect(problems).toEqual([]);
    expect(history.map((record) => record.version)).toEqual(['v1.0', 'v1.1', 'v2.0']);
    expect(latestVersion(history)).toBe('v2.0');
    expect(latestVersion([])).toBeUndefined();
    expect(historyJson(history)).toEqual({
      'v1.0': { tag: 'BASELINE', note: 'Import' },
      'v1.1': { tag: 'LB-1', file: 'schemas/A.yaml', add: [{ path: '/properties/x', value: { type: 'string' } }] },
      'v2.0': { tag: 'LB-2', file: 'schemas/A.yaml', new: true, from: 'schemas/B.yaml' },
    });
    expect(baselineEntry('Import of x')).toEqual({ tag: 'BASELINE', note: 'Import of x' });
  });

  it('reports malformed entries and broken sequences', () => {
    const { history, problems } = parseHistory(
      {
        'v1.1': { tag: 'A' },
        'v1.3': { tag: 'B', new: 'yes', extra: 1 },
        latest: { tag: 'C' },
        'v2.0': 'scalar',
        'v3.0': { note: 'x' },
        'v4.0': { tag: 4 },
      },
      '/migrations',
    );
    expect(history.map((record) => record.version)).toEqual(['v1.1', 'v1.3']);
    expect(problems).toEqual([
      { pointer: '/migrations/latest', code: 'bad-version-key' },
      { pointer: '/migrations/v1.1', code: 'first-version' },
      { pointer: '/migrations/v1.3', code: 'history-sequence' },
      { pointer: '/migrations/v1.3/extra', code: 'unknown-field' },
      { pointer: '/migrations/v1.3/new', code: 'bad-type' },
      { pointer: '/migrations/v2.0', code: 'not-object' },
      { pointer: '/migrations/v3.0/tag', code: 'missing-field' },
      { pointer: '/migrations/v4.0/tag', code: 'bad-type' },
    ]);
    expect(parseHistory([], '/m')).toEqual({ history: [], problems: [{ pointer: '/m', code: 'not-object' }] });
    expect(parseHistoryEntry({ tag: 'X', add: 'no' }, '')).toEqual({
      entry: { tag: 'X' },
      problems: [{ pointer: '/add', code: 'not-list' }],
    });
  });
});
