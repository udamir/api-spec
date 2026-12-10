import { BaseResolver, Source, createConfig, lintDocument } from '@redocly/openapi-core';
import fc from 'fast-check';
import { describe, expect, it } from 'vite-plus/test';
import type { JsonObject } from '../../src/util/index.ts';
import { ambiguousPaths, identicalPaths } from '../../src/lint/ambiguousPaths.ts';
import { engineRuleConfig, lintAssembled, pointerOf } from '../../src/lint/redocly.ts';

/** The problems of the library's own `no-ambiguous-paths` with the other engine rules as aspec configures them. */
async function libraryProblems(document: JsonObject) {
  const rules = Object.fromEntries(
    Object.entries(engineRuleConfig()).map(([code, level]) => [code.replace(/^aspec\//, ''), level]),
  );
  const config = await createConfig({ extends: [], rules });
  const source = new Source('/aspec/assembled.json', JSON.stringify(document));
  const problems = await lintDocument({
    document: { source, parsed: structuredClone(document) },
    config,
    externalRefResolver: new BaseResolver(),
  });
  return problems.map((problem) => ({
    code: problem.ruleId,
    pointer: pointerOf(problem.location[0]),
    message: problem.message,
  }));
}

function documentOf(paths: readonly string[]): JsonObject {
  const responses = { '200': { description: 'ok' }, '400': { description: 'bad' } };
  return {
    openapi: '3.1.0',
    info: { title: 't', version: '1' },
    paths: Object.fromEntries(paths.map((path, index) => [path, { get: { operationId: `op${index}`, responses } }])),
  };
}

const SEGMENTS = ['a', 'b', 'users', '{id}', '{name}', '{x}', '{}', '{a}b', 'v1', '~x', '', 'q?x=1'];
const PATH = fc
  .array(fc.constantFrom(...SEGMENTS), { minLength: 1, maxLength: 4 })
  .map((segments) => `/${segments.join('/')}`);

const isTemplate = (part: string | undefined): boolean => /^{.+?}$/.test(part ?? '');

/** The library's comparison of two paths. */
function ambiguous(a: string, b: string): boolean {
  const [x, y] = [a.split('/'), b.split('/')];
  if (x.length !== y.length) return false;
  const same = x.every((part, index) => isTemplate(part) || isTemplate(y[index]) || part === y[index]);
  return same && x.filter(isTemplate).length === y.filter(isTemplate).length;
}

/** The library's pairwise scan (`no-ambiguous-paths`), as the reference. */
function naive(paths: readonly string[]): { path: string; earlier: string }[] {
  return paths.flatMap((path, index) => {
    const earlier = paths.slice(0, index).find((seen) => ambiguous(seen, path));
    return earlier === undefined ? [] : [{ path, earlier }];
  });
}

describe('no-ambiguous-paths', () => {
  it('reports the first earlier ambiguous path across template positions', () => {
    const paths = ['/a/{id}', '/a/b', '/{x}/b', '/a/{y}', '/{p}/{q}', '/c/{z}', '/c/{w}', '/{p}/{r}'];
    expect(ambiguousPaths(paths)).toEqual([
      { path: '/{x}/b', earlier: '/a/{id}' },
      { path: '/a/{y}', earlier: '/a/{id}' },
      { path: '/c/{z}', earlier: '/{x}/b' },
      { path: '/c/{w}', earlier: '/{x}/b' },
      { path: '/{p}/{r}', earlier: '/{p}/{q}' },
    ]);
    // the earliest path wins across masks, whichever mask was seen first
    expect(ambiguousPaths(['/x/{b}/c', '/{a}/y/c', '/{d}/y/c', '/q/{e}/c'])).toEqual([
      { path: '/{a}/y/c', earlier: '/x/{b}/c' },
      { path: '/{d}/y/c', earlier: '/x/{b}/c' },
      { path: '/q/{e}/c', earlier: '/{a}/y/c' },
    ]);
    expect(ambiguousPaths(['/a/b', '/a/c'])).toEqual([]);
  });

  it('reports paths that differ only by template names, never after an empty path (as the library does)', () => {
    expect(identicalPaths(['/a/{x}', '/a/{y}', '', '', '/b'])).toEqual([{ path: '/a/{y}', earlier: '/a/{x}' }]);
  });

  it('matches the pairwise scan on random paths', () => {
    fc.assert(
      fc.property(fc.uniqueArray(PATH, { maxLength: 40 }), (paths) => {
        expect(ambiguousPaths(paths)).toEqual(naive(paths));
      }),
      { numRuns: 500 },
    );
  });

  it('gives the same problems in the same order as the library rules (random paths)', async () => {
    await fc.assert(
      fc.asyncProperty(fc.uniqueArray(PATH, { minLength: 1, maxLength: 25 }), async (paths) => {
        const document = documentOf(paths);
        expect(await lintAssembled(document)).toEqual(await libraryProblems(document));
      }),
      { numRuns: 150 },
    );
  });
});
