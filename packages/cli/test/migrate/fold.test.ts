import { describe, expect, it } from 'vite-plus/test';
import { ordersBase } from '../support/migrate.ts';
import { DEFAULT_LAYOUT } from '../../src/layout/index.ts';
import { ROOT_CONTEXTS, childContext } from '../../src/oas/index.ts';
import type { ChangeLists } from '../../src/revision/index.ts';
import { foldGroups, foldLists } from '../../src/migrate/fold.ts';
import { contextResolver } from '../../src/migrate/tidy.ts';
import type { ChangeGroup } from '../../src/migrate/types.ts';

const SCHEMA = childContext(ROOT_CONTEXTS['schema-model'], 'v1.0', {});
const ORDER = 'schemas/Order.yaml';

function fold(first: ChangeLists, then: ChangeLists): ChangeLists | undefined {
  return foldLists(first, then, SCHEMA);
}

describe('foldLists', () => {
  it('add then update is an add of the new value; add then remove is nothing; add then rename moves the add', () => {
    const add = { add: [{ path: '/properties/a', value: { type: 'string' } }] };
    expect(fold(add, { update: [{ path: '/properties/a', value: { type: 'integer' } }] })).toEqual({
      add: [{ path: '/properties/a', value: { type: 'integer' } }],
    });
    expect(fold(add, { remove: [{ path: '/properties/a' }] })).toEqual({});
    expect(fold(add, { rename: [{ path: '/properties/a', to: 'b' }] })).toEqual({
      add: [{ path: '/properties/b', value: { type: 'string' } }],
    });
  });

  it('folds a change inside an added or updated value into the value', () => {
    const add = { add: [{ path: '/properties/a', value: { type: 'string' } }] };
    expect(fold(add, { add: [{ path: '/properties/a/maxLength', value: 3 }] })).toEqual({
      add: [{ path: '/properties/a', value: { type: 'string', maxLength: 3 } }],
    });
    const update = { update: [{ path: '/properties/a', value: { type: 'string', maxLength: 3 } }] };
    expect(fold(update, { remove: [{ path: '/properties/a/maxLength' }] })).toEqual({
      update: [{ path: '/properties/a', value: { type: 'string' } }],
    });
    expect(fold(update, { remove: [{ path: '/properties/a/nothing' }] })).toBeUndefined();
  });

  it('update then update is the last; update then remove is a remove; update then rename keeps both, renamed', () => {
    const update = { update: [{ path: '/properties/a/maxLength', value: 3, note: 'n' }] };
    expect(fold(update, { update: [{ path: '/properties/a/maxLength', value: 4 }] })).toEqual({
      update: [{ path: '/properties/a/maxLength', value: 4, note: 'n' }],
    });
    expect(fold(update, { remove: [{ path: '/properties/a/maxLength' }] })).toEqual({
      remove: [{ path: '/properties/a/maxLength', note: 'n' }],
    });
    const whole = { update: [{ path: '/properties/a', value: { type: 'string' } }] };
    expect(fold(whole, { rename: [{ path: '/properties/a', to: 'b' }] })).toEqual({
      rename: [{ path: '/properties/a', to: 'b' }],
      update: [{ path: '/properties/b', value: { type: 'string' } }],
    });
  });

  it('remove then add is an update; a later change below a removed or updated node replaces earlier ones', () => {
    expect(
      fold({ remove: [{ path: '/properties/a' }] }, { add: [{ path: '/properties/a', value: { type: 'string' } }] }),
    ).toEqual({
      update: [{ path: '/properties/a', value: { type: 'string' } }],
    });
    expect(
      fold({ remove: [{ path: '/properties/a' }] }, { update: [{ path: '/properties/a', value: 1 }] }),
    ).toBeUndefined();
    expect(
      fold({ update: [{ path: '/properties/a/maxLength', value: 3 }] }, { remove: [{ path: '/properties/a' }] }),
    ).toEqual({
      remove: [{ path: '/properties/a' }],
    });
  });

  it('rename a→b then b→c is a→c; a change of the renamed node folds onto the rename', () => {
    const rename = { rename: [{ path: '/properties/a', to: 'b' }] };
    expect(fold(rename, { rename: [{ path: '/properties/b', to: 'c' }] })).toEqual({
      rename: [{ path: '/properties/a', to: 'c' }],
    });
    expect(fold(rename, { remove: [{ path: '/properties/b' }] })).toEqual({ remove: [{ path: '/properties/a' }] });
    expect(fold(rename, { update: [{ path: '/properties/b/type', value: 'integer' }] })).toEqual({
      rename: [{ path: '/properties/a', to: 'b' }],
      update: [{ path: '/properties/b/type', value: 'integer' }],
    });
    expect(fold(rename, { add: [{ path: '/properties/a', value: true }] })).toBeUndefined();
  });

  it('a rename after changes below the renamed node moves them under the new name', () => {
    const first = {
      update: [{ path: '/properties/a/maxLength', value: 3 }],
      add: [{ path: '/required/-', value: 'x' }],
    };
    expect(fold(first, { rename: [{ path: '/properties/a', to: 'b' }] })).toEqual({
      rename: [{ path: '/properties/a', to: 'b' }],
      update: [{ path: '/properties/b/maxLength', value: 3 }],
      add: [{ path: '/required/-', value: 'x' }],
    });
  });

  it('refuses a fold whose lists would touch one node twice or rename onto a changed node', () => {
    expect(
      fold({ remove: [{ path: '/properties/b' }] }, { rename: [{ path: '/properties/a', to: 'b' }] }),
    ).toBeUndefined();
    expect(
      fold({ add: [{ path: '/required/-', value: 'a' }] }, { add: [{ path: '/required/-', value: 'b' }] }),
    ).toEqual({
      add: [
        { path: '/required/-', value: 'a' },
        { path: '/required/-', value: 'b' },
      ],
    });
    expect(
      fold({ rename: [{ path: '/properties/a', to: 'b' }] }, { rename: [{ path: '/properties/x', to: 'a' }] }),
    ).toEqual({
      rename: [
        { path: '/properties/a', to: 'b' },
        { path: '/properties/x', to: 'a' },
      ],
    });
  });
});

describe('foldGroups', () => {
  it('merges groups on the same file, drops new+delete, keeps order-dependent groups apart', async () => {
    const contextOf = contextResolver(await ordersBase(), DEFAULT_LAYOUT);
    const groups: ChangeGroup[] = [
      { file: ORDER, add: [{ path: '/properties/x', value: { type: 'string' } }], note: 'first' },
      { file: 'schemas/New.yaml', new: true, content: { type: 'object' } },
      { file: ORDER, update: [{ path: '/properties/x/type', value: 'integer' }] },
      { file: 'schemas/New.yaml', add: [{ path: '/properties', value: { a: { type: 'string' } } }] },
      { file: 'schemas/Gone.yaml', new: true, content: { type: 'string' } },
      { file: 'schemas/Gone.yaml', delete: true },
      { file: 'schemas/Money.yaml', update: [{ path: '/properties/amount/minimum', value: 1 }] },
      { file: 'schemas/Money.yaml', delete: true },
      { file: 'types/OrderId.yaml', rename: [{ path: '', to: 'types/Id.yaml' }] },
      { file: 'types/OrderId.yaml', new: true, content: { type: 'string' } },
      { file: 'schemas/Copy.yaml', new: true, from: ORDER },
      { file: ORDER, remove: [{ path: '/properties/note' }] },
      { file: 'schemas/Schedule.yaml', update: [{ path: '/properties/nothing/type', value: 'x' }] },
      { file: 'schemas/Schedule.yaml', remove: [{ path: '/properties/nothing' }] },
    ];
    expect(foldGroups(groups, contextOf)).toEqual([
      { file: ORDER, add: [{ path: '/properties/x', value: { type: 'integer' } }], note: 'first' },
      { file: 'schemas/New.yaml', new: true, content: { type: 'object', properties: { a: { type: 'string' } } } },
      { file: 'schemas/Money.yaml', delete: true },
      { file: 'types/OrderId.yaml', rename: [{ path: '', to: 'types/Id.yaml' }] },
      { file: 'types/OrderId.yaml', new: true, content: { type: 'string' } },
      { file: 'schemas/Copy.yaml', new: true, from: ORDER },
      { file: ORDER, remove: [{ path: '/properties/note' }] },
      { file: 'schemas/Schedule.yaml', remove: [{ path: '/properties/nothing' }] },
    ]);
  });

  it('keeps groups apart when the file has no context or a change does not fold', async () => {
    const contextOf = contextResolver(await ordersBase(), DEFAULT_LAYOUT);
    const missing: ChangeGroup[] = [
      { file: 'schemas/Nope.yaml', add: [{ path: '/a', value: 1 }] },
      { file: 'schemas/Nope.yaml', add: [{ path: '/b', value: 1 }] },
    ];
    expect(foldGroups(missing, contextOf)).toEqual(missing);
    const content: ChangeGroup[] = [
      { file: 'schemas/New.yaml', new: true, content: { type: 'object' } },
      { file: 'schemas/New.yaml', remove: [{ path: '/properties' }] },
    ];
    expect(foldGroups(content, contextOf)).toEqual(content);
    const unfoldable: ChangeGroup[] = [
      { file: ORDER, remove: [{ path: '/properties/b' }] },
      { file: ORDER, rename: [{ path: '/properties/a', to: 'b' }] },
    ];
    expect(foldGroups(unfoldable, contextOf)).toEqual(unfoldable);
    const fromSource: ChangeGroup[] = [
      { file: 'schemas/Copy.yaml', new: true, from: ORDER },
      { file: 'schemas/Copy.yaml', add: [{ path: '/properties/y', value: true }] },
    ];
    expect(foldGroups(fromSource, contextOf)).toEqual([
      { file: 'schemas/Copy.yaml', new: true, from: ORDER, add: [{ path: '/properties/y', value: true }] },
    ]);
  });
});
