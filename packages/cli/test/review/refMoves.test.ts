import { describe, expect, it } from 'vite-plus/test';
import type { Migration } from '../../src/migrate/index.ts';
import type { HistoryRecord } from '../../src/revision/index.ts';
import { isCascadeEntry, withCanonicalRefs } from '../../src/review/refMoves.ts';

const record = (entry: Partial<HistoryRecord['entry']>): HistoryRecord => ({
  version: 'v1.1',
  entry: { tag: 'M-1', update: [{ path: '/properties/total/$ref', value: './Amount.yaml#/v1.0' }], ...entry },
});

describe('references compared through file moves (migrations-007)', () => {
  it('writes every resolvable reference from the head file, a moved target at its new path', () => {
    const moved = new Map([['schemas/Money.yaml', 'schemas/common/Amount.yaml']]);
    const value = {
      allOf: [{ $ref: './Money.yaml#/v1.0' }, { $ref: '../types/OrderId.yaml' }],
      properties: { self: { $ref: '#/properties/a' }, odd: { $ref: 1 } },
    };
    expect(withCanonicalRefs(value, { from: 'schemas/Order.yaml', to: 'schemas/v2/Order.yaml', moved })).toEqual({
      allOf: [{ $ref: '../common/Amount.yaml#/v1.0' }, { $ref: '../../types/OrderId.yaml' }],
      properties: { self: { $ref: '#/properties/a' }, odd: { $ref: 1 } },
    });
  });

  it('recognizes the reference updates the cascade wrote', () => {
    const rename: Migration = {
      migration: 'M-1',
      tag: 'M-1',
      title: 'Move Money',
      changes: [{ file: 'schemas/Money.yaml', rename: [{ path: '', to: 'schemas/Amount.yaml' }] }],
    };
    const named: Migration = { ...rename, changes: [{ file: 'schemas/Order.yaml' }] };
    const files = ['schemas/Order.yaml'];
    expect(isCascadeEntry(record({}), { files, migration: rename })).toBe(true);
    expect(isCascadeEntry(record({}), { files, migration: named })).toBe(false);
    expect(isCascadeEntry(record({}), { files })).toBe(false);
    expect(isCascadeEntry(record({ add: [{ path: '/a', value: 1 }] }), { files, migration: rename })).toBe(false);
    expect(
      isCascadeEntry(record({ update: [{ path: '/description', value: 'x' }] }), { files, migration: rename }),
    ).toBe(false);
    expect(isCascadeEntry(record({ update: [] }), { files, migration: rename })).toBe(false);
  });
});
