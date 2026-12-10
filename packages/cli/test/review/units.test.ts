import { describe, expect, it } from 'vite-plus/test';
import type { ClassifiedChange } from '../../src/compare/index.ts';
import { fileKeys, nodeKeys, sectionOf } from '../../src/review/ledger.ts';
import type { History } from '../../src/revision/index.ts';
import { entryChanges, fieldKind, recordedRenames, withRenames } from '../../src/review/models.ts';
import { diffValues, elementText, isUnder, lastSegment } from '../../src/review/nodes.ts';
import { areaOf } from '../../src/review/policy.ts';
import { apiChange, classLabel, inlineValues, placeOf } from '../../src/review/text.ts';
import type { Groups } from '../../src/review/groups.ts';
import type { ChangedFile } from '../../src/review/files.ts';
import { capped, listMd, valueMd } from '../../src/review/md.ts';

function change(partial: Partial<ClassifiedChange>): ClassifiedChange {
  return {
    class: 'breaking',
    action: 'replace',
    keyword: 'x',
    rule: 'r',
    pointer: '/x',
    context: {},
    ...partial,
  };
}

function kind(request: Partial<ClassifiedChange>, response: Partial<ClassifiedChange>): string {
  return fieldKind(change(request), change(response));
}

describe('diffValues', () => {
  it('finds the smallest changed nodes', () => {
    expect(diffValues({ a: 1, b: { c: 1 } }, { b: { c: 2 }, d: null })).toEqual([
      { pointer: '/a', action: 'remove', before: 1 },
      { pointer: '/b/c', action: 'replace', before: 1, after: 2 },
      { pointer: '/d', action: 'add', after: null },
    ]);
    expect(diffValues({ a: 1, b: 2 }, { b: 2, a: 1 })).toEqual([]);
    expect(diffValues(1, 'x')).toEqual([{ pointer: '', action: 'replace', before: 1, after: 'x' }]);
  });

  it('compares scalar arrays as sets, others by element or whole', () => {
    expect(diffValues(['a', 'b/c'], ['a', 'd', 1])).toEqual([
      { pointer: '/[=b~1c]', action: 'remove', before: 'b/c' },
      { pointer: '/[=d]', action: 'add', after: 'd' },
      { pointer: '/[=1]', action: 'add', after: 1 },
    ]);
    expect(diffValues(['a', 'b'], ['b', 'a'])).toEqual([
      { pointer: '', action: 'replace', before: ['a', 'b'], after: ['b', 'a'] },
    ]);
    expect(diffValues([{ a: 1 }], [{ a: 2 }])).toEqual([{ pointer: '/0/a', action: 'replace', before: 1, after: 2 }]);
    expect(diffValues([{ a: 1 }], [{ a: 1 }, {}])).toHaveLength(1);
  });

  it('skips the node pairs the caller names', () => {
    expect(diffValues({ a: { b: 1 } }, { a: { b: 2 } }, { skip: (pointer) => pointer === '/a' })).toEqual([]);
  });

  it('has pointer helpers', () => {
    expect(lastSegment('/a/b~1c')).toBe('b/c');
    expect(lastSegment('')).toBe('');
    expect(isUnder('/a/b', '/a')).toBe(true);
    expect(isUnder('/ab', '/a')).toBe(false);
    expect(elementText(true)).toBe('true');
  });
});

describe('API context text', () => {
  it('names places in API words with values apart', () => {
    expect(placeOf('/requestBody/content/application~1json/schema/properties/a/items/enum')).toEqual([
      { word: 'request' },
      { value: 'a[]' },
      { value: 'enum' },
    ]);
    expect(placeOf('/responses/200/headers/X-Rate/schema/type/[=string]')).toEqual([
      { word: 'response', value: '200' },
      { word: 'header', value: 'X-Rate' },
      { word: 'type', value: 'string' },
    ]);
    expect(placeOf('/parameters/0/schema/items')).toEqual([{ word: 'parameter', value: '0[]' }]);
    expect(placeOf('/items')).toEqual([{ word: '[]' }]);
    expect(placeOf('/parameters')).toEqual([{ word: 'parameter' }]);
    expect(placeOf('/requestBody/content/application~1json/schema/$cycle/Dog/allOf/1/required/[=bark]')).toEqual([
      { word: 'request' },
      { word: 'model', value: 'Dog' },
      { word: 'allOf part', value: '2' },
      { word: 'required', value: 'bark' },
    ]);
    expect(placeOf('/parameters/[in=query,name=limit]/schema/maximum')).toEqual([
      { word: 'query parameter', value: 'limit' },
      { value: 'maximum' },
    ]);
    expect(placeOf('/parameters/[name=id]')).toEqual([{ word: 'parameter', value: 'id' }]);
    expect(placeOf('no pointer')).toEqual([{ word: 'endpoint' }]);
    expect(placeOf('/callbacks/onEvent/links/self/examples/one/required')).toEqual([
      { word: 'callback', value: 'onEvent' },
      { word: 'link', value: 'self' },
      { word: 'example', value: 'one' },
      { value: 'required' },
    ]);
    expect(placeOf('/required')).toEqual([{ value: 'required' }]);
    expect(placeOf('/enum/[=a]')).toEqual([{ word: 'enum value', value: 'a' }]);
    expect(placeOf('')).toEqual([{ word: 'endpoint' }]);
  });

  it('reads like the resolved contract: no $ref steps, compositions named as parts and options', () => {
    expect(placeOf('/requestBody/content/a~1b/schema/$ref/properties/trackingNumber')).toEqual([
      { word: 'request' },
      { value: 'trackingNumber' },
    ]);
    expect(placeOf('/responses/200/content/a~1b/schema/oneOf/1/properties/iban/maxLength')).toEqual([
      { word: 'response', value: '200' },
      { word: 'oneOf option', value: '2' },
      { value: 'iban' },
      { value: 'maxLength' },
    ]);
    expect(placeOf('/allOf/0/anyOf/x')).toEqual([
      { word: 'allOf part', value: '1' },
      { word: 'anyOf option', value: 'x' },
    ]);
    expect(placeOf('/allOf')).toEqual([{ value: 'allOf' }]);
    expect(placeOf('/discriminator/mapping/card/properties/amount')).toEqual([
      { word: 'discriminator value', value: 'card' },
      { value: 'amount' },
    ]);
    expect(placeOf('/discriminator')).toEqual([{ value: 'discriminator' }]);
    expect(placeOf('/discriminator/propertyName')).toEqual([{ value: 'discriminator' }, { value: 'propertyName' }]);
  });

  it('writes a sentence per change', () => {
    expect(
      apiChange(change({ pointer: '/responses/200/content/a~1b/schema/required/[=id]', action: 'add', after: 'id' }))
        .text,
    ).toBe('response 200: required id added (breaking)');
    expect(apiChange(change({ before: { a: 1 }, after: 2 })).text).toBe('x: changed (breaking)');
    expect(apiChange(change({ before: 'a', after: 2 })).text).toBe('x: changed from a to 2 (breaking)');
    const whole = apiChange(change({ pointer: '', action: 'add', class: 'non-breaking', after: { summary: 's' } }));
    expect(whole).toMatchObject({ text: 'endpoint: added (non-breaking)' });
    expect(whole.after).toBeUndefined();
    expect(classLabel('annotation')).toBe('documentation');
    expect(inlineValues({ action: 'replace' })).toEqual({ before: null, after: null });
    const exclusion = { pointer: '/properties/id', rule: 'property-exclusion', keyword: 'properties' };
    expect(apiChange(change({ ...exclusion, action: 'add', after: false })).text).toBe('id: excluded (breaking)');
    expect(apiChange(change({ ...exclusion, before: { type: 'string' }, after: false })).text).toBe(
      'id: excluded (breaking)',
    );
    expect(apiChange(change({ ...exclusion, action: 'remove', before: false })).text).toBe(
      'id: no longer excluded (breaking)',
    );
    expect(apiChange(change({ ...exclusion, before: false, after: { type: 'string' } })).verb).toBe(
      'no longer excluded',
    );
  });
});

describe('model fields', () => {
  it('names a field change by its classes at the two positions', () => {
    expect(fieldKind(undefined, change({ class: 'non-breaking' }))).toBe('tightened');
    expect(fieldKind(change({ class: 'non-breaking' }), undefined)).toBe('loosened');
    expect(fieldKind(undefined, change({ class: 'annotation' }))).toBe('documentation');
    expect(fieldKind(undefined, change({ class: 'non-breaking', rule: 'property-exclusion', after: false }))).toBe(
      'removed',
    );
    expect(kind({ rule: 'property-exclusion', before: false, after: {} }, {})).toBe('added');
    expect(kind({ rule: 'reference-move' }, {})).toBe('reference');
    expect(kind({ keyword: 'properties', action: 'add' }, {})).toBe('added');
    expect(kind({ keyword: 'properties', action: 'remove' }, {})).toBe('removed');
    expect(kind({ keyword: 'properties' }, { class: 'annotation' })).toBe('tightened');
    expect(kind({ class: 'annotation' }, { class: 'annotation' })).toBe('documentation');
    expect(kind({}, { class: 'non-breaking' })).toBe('tightened');
    expect(kind({ class: 'non-breaking' }, {})).toBe('loosened');
    expect(kind({}, {})).toBe('changed');
  });

  it('lists the change items of an entry', () => {
    expect(
      entryChanges({
        new: true,
        from: 'a.yaml',
        rename: [
          { path: '', to: 'b.yaml' },
          { path: '/p', to: 'q' },
        ],
        add: [{ path: '/x', value: 1 }],
      }),
    ).toEqual(['new from a.yaml', 'rename file to b.yaml', 'rename /p to q', 'add /x']);
    expect(entryChanges({ new: true })).toEqual(['new']);
  });
});

/** A model history: the baseline, then a migration that renamed a key and the file. */
function history(records: number): History {
  return [
    { version: 'v1.0', entry: { tag: 'BASELINE' } },
    {
      version: 'v2.0',
      entry: {
        tag: 'T-4',
        rename: [
          { path: '/properties/zip', to: 'postalCode' },
          { path: '', to: 'schemas/Site.yaml' },
        ],
      },
    },
  ].slice(0, records);
}

describe('recorded key renames', () => {
  it('are the key renames of the history entries the range added (file renames left out)', () => {
    const before = { version: 'v1.0', content: {}, history: history(1) };
    const after = { version: 'v2.0', content: {}, history: history(2) };
    expect([...recordedRenames(before, after)]).toEqual([['/properties/zip', 'postalCode']]);
    expect([...recordedRenames(after, after)]).toEqual([]);
    expect([...recordedRenames(undefined, undefined)]).toEqual([]);
  });

  it('turn a removal and an addition into one renamed field with the worse class at each position', () => {
    const fields = [
      {
        pointer: '/properties/postalCode',
        kind: 'added',
        keyword: 'properties',
        request: 'non-breaking',
        response: 'non-breaking',
      },
      { pointer: '/properties/city', kind: 'documentation', keyword: 'description', request: 'annotation' },
      {
        pointer: '/properties/zip',
        kind: 'removed',
        keyword: 'properties',
        request: 'breaking',
        response: 'non-breaking',
      },
    ] as const;
    expect(withRenames(fields, new Map([['/properties/zip', 'postalCode']]))).toEqual([
      { pointer: '/properties/city', kind: 'documentation', keyword: 'description', request: 'annotation' },
      {
        pointer: '/properties/zip',
        kind: 'renamed',
        keyword: 'properties',
        to: 'postalCode',
        request: 'breaking',
        response: 'non-breaking',
      },
    ]);
    // a rename whose two sides the comparison does not show (edited further, or not a property) stays as it is
    expect(withRenames(fields, new Map([['/properties/street', 'line1']]))).toEqual(fields);
    const readOnly = [
      { pointer: '/properties/a', kind: 'removed', keyword: 'properties', response: 'non-breaking' },
      { pointer: '/properties/b', kind: 'added', keyword: 'properties', response: 'non-breaking' },
    ] as const;
    expect(withRenames(readOnly, new Map([['/properties/a', 'b']]))).toEqual([
      { pointer: '/properties/a', kind: 'renamed', keyword: 'properties', to: 'b', response: 'non-breaking' },
    ]);
  });
});

describe('ledger keys', () => {
  const groups: Groups = { items: [], claim: () => undefined };

  it('maps keys to sections and kinds to keys', () => {
    expect(sectionOf('model:x')).toBe('models');
    expect(sectionOf('document')).toBe('endpoints');
    expect(sectionOf('bogus:x')).toBe('unclassified');
    const unknown: ChangedFile = { path: 'x.yaml', status: 'modified', kind: 'unknown', formattingOnly: false };
    expect(fileKeys(unknown)).toEqual([]);
    expect(nodeKeys({ file: 'x.yaml', kind: 'unknown', role: 'content', pointer: '', action: 'add' }, groups)).toEqual(
      [],
    );
    expect(
      nodeKeys({ file: 'm.yaml', kind: 'migration', role: 'content', pointer: '', action: 'add' }, groups),
    ).toEqual(['migration:m.yaml']);
    expect(
      nodeKeys({ file: 'migrations.yaml', kind: 'inventory', role: 'content', pointer: '', action: 'add' }, groups),
    ).toEqual(['migrations:inventory']);
    expect(
      nodeKeys({ file: 's.yaml', kind: 'security-scheme', role: 'content', pointer: '', action: 'add' }, groups),
    ).toEqual(['document']);
    expect(
      nodeKeys({ file: 'e.yaml', kind: 'endpoint-examples', role: 'content', pointer: '', action: 'add' }, groups),
    ).toEqual(['endpoint-file:e.yaml']);
    expect(areaOf('')).toBe('other');
    expect(areaOf('/bundle/stripExtensions/0')).toBe('bundle.stripExtensions');
    expect(areaOf('/bundle/outputs')).toBe('other');
  });
});

describe('Markdown helpers', () => {
  it('caps lists and values', () => {
    const many = Array.from({ length: 23 }, (_, index) => `v${index}`);
    expect(listMd(many)).toMatch(/, and 3 more$/);
    expect(capped(many, 'items', 20)).toHaveLength(21);
    expect(valueMd('x'.repeat(100))).toBe(`\`${'x'.repeat(77)}...\``);
  });
});
