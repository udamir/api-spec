import { describe, expect, it } from 'vite-plus/test';
import { endpointFile, modelFile, withFiles } from '../support/lint.ts';
import { buildTree, ordersFiles } from '../support/tree.ts';
import { assemble } from '../../src/assemble/index.ts';
import { buildGraph } from '../../src/graph/index.ts';
import type { Finding } from '../../src/report/index.ts';
import { endpointContext, originLocation, rangeIn, treeFinding } from '../../src/lint/finding.ts';
import { normalizeRefs } from '../../src/lint/nodes.ts';
import { PARSED_TREE, RESOLVED_REFERENCES } from '../../src/lint/requirements.ts';
import { inScope } from '../../src/lint/scope.ts';
import { documentRef, documentValidator } from '../../src/lint/validator.ts';

const shared = ordersFiles('shared');
const tree = await buildTree(
  withFiles(shared, {
    'api/x/bad.yaml': endpointFile('get /x', { responses: { '200': { description: 'x' } } }),
    'schemas/Loose.yaml': 'type: string\n',
  }),
);

describe('finding helpers', () => {
  it('finds the range of a pointer or its nearest ancestor', () => {
    expect(rangeIn(tree, 'api/orders/getOrder.yaml', '/parameters/0/name')?.startLine).toBe(9);
    expect(rangeIn(tree, 'api/orders/getOrder.yaml', '/parameters/0/nope/deeper')?.startLine).toBe(9);
    expect(rangeIn(tree, 'nope.yaml', '')).toBeUndefined();
  });

  it('gives endpoint files their API context', () => {
    expect(endpointContext(tree, 'api/orders/getOrder.yaml')).toEqual({
      endpoint: 'getOrder',
      route: 'GET /orders/{orderId}',
    });
    expect(endpointContext(tree, 'api/x/bad.yaml')).toEqual({ endpoint: 'bad' });
    expect(endpointContext(tree, 'schemas/Money.yaml')).toBeUndefined();
    expect(endpointContext(tree, undefined)).toBeUndefined();
    const located = treeFinding(tree, 'RF-002', { template: 'missing-file', file: 'api/x/bad.yaml', pointer: '/nope' });
    expect(located.context).toEqual({ endpoint: 'bad' });
    expect(located.location.range?.startLine).toBe(2);
  });

  it('maps assembled pointers through the origin index', async () => {
    const assembled = assemble(tree);
    expect(originLocation(assembled, '/info/title')).toMatchObject({ file: 'openapi.yaml', pointer: '/info/title' });
    const bare = assemble(await buildTree(withFiles(shared, { 'openapi.yaml': null })));
    expect(originLocation(bare, '/openapi')).toEqual({});
  });
});

function finding(rule: string, template: string): Finding {
  return treeFinding(tree, rule, { template, file: 'x', pointer: '' });
}

describe('requirements', () => {
  it('breaks parsed-tree on parse errors and unversioned model files', () => {
    const blockers = [
      finding('IN-001', 'syntax'),
      finding('RV-002', 'not-versioned'),
      finding('RV-002', 'history-entry'),
    ];
    expect(PARSED_TREE.blockers(blockers).map((f) => f.rule)).toEqual(['IN-001', 'RV-002']);
  });

  it('breaks resolved-references on unresolved references and broken forms, not on $defs', () => {
    const blockers = [
      finding('RF-001', 'remote'),
      finding('RF-002', 'missing-file'),
      finding('RF-004', 'same-file'),
      finding('RF-004', 'defs'),
      finding('RV-001', 'no-version'),
    ];
    expect(RESOLVED_REFERENCES.blockers(blockers).map((f) => f.message.template)).toEqual([
      'remote',
      'missing-file',
      'same-file',
    ]);
  });
});

describe('changed-file scope', () => {
  const graph = buildGraph(tree);
  const at = (file?: string, related?: string): Finding =>
    treeFinding(tree, 'RF-002', {
      template: 'missing-file',
      ...(file === undefined ? {} : { file, pointer: '' }),
      ...(related === undefined ? {} : { related: [{ file: related, role: 'x' }] }),
    });

  it('keeps findings in changed files, in files reaching them, related to them, and without a file', () => {
    const findings = [
      at('types/OrderId.yaml'),
      at('api/orders/getOrder.yaml'),
      at('api/orders/createOrder.yaml'),
      at('schemas/errors/Error.yaml', 'types/OrderId.yaml'),
      at(),
      at('nowhere.yaml'),
    ];
    const kept = inScope(findings, { tree, graph, changed: new Set(['types/OrderId.yaml']) });
    expect(kept.map((f) => f.location.file)).toEqual([
      'types/OrderId.yaml',
      'api/orders/getOrder.yaml',
      'api/orders/createOrder.yaml',
      'schemas/errors/Error.yaml',
      undefined,
    ]);
  });

  it('keeps files that reference a deleted changed file through a dangling reference (issues-06)', async () => {
    const deleted = await buildTree(withFiles(shared, { 'types/OrderId.yaml': null }));
    const findings = [
      at('schemas/Order.yaml'),
      at('api/orders/getOrder.yaml'),
      at('schemas/Money.yaml'),
      at('types/OrderStatus.yaml'),
    ];
    const kept = inScope(findings, {
      tree: deleted,
      graph: buildGraph(deleted),
      changed: new Set(['types/OrderId.yaml']),
    });
    expect(kept.map((f) => f.location.file)).toEqual(['schemas/Order.yaml', 'api/orders/getOrder.yaml']);
    const full = buildGraph(deleted);
    const odd = { ...full.edges[0]!, from: 'schemas/Money.yaml', ref: 'https://x', problem: 'missing-file' as const };
    const unresolved = inScope(findings, { tree: deleted, graph: { ...full, edges: [odd] }, changed: new Set(['x']) });
    expect(unresolved).toEqual([]);
  });
});

function cardAlias(file: string): string | undefined {
  return file === 'schemas/Card.yaml' ? 'copy:1' : undefined;
}

describe('nodes', () => {
  it('normalizes resolvable references to repository paths and keeps the others', () => {
    const value = { a: [{ $ref: '../types/OrderId.yaml#/v1.0' }, { $ref: 'https://x/y' }, { $ref: 1 }], b: 'c' };
    expect(normalizeRefs(value, 'schemas/Order.yaml')).toEqual({
      a: [{ $ref: 'types/OrderId.yaml#/v1.0' }, { $ref: 'https://x/y' }, { $ref: 1 }],
      b: 'c',
    });
  });

  it('normalizes discriminator mapping values and writes aliased files as their stand-in', () => {
    const value = {
      oneOf: [{ $ref: './Card.yaml#/v1.0/inner' }],
      discriminator: { propertyName: 'k', mapping: { a: './Card.yaml#/v1.0', b: './Bank.yaml', c: 1, d: 'https://x' } },
      properties: { discriminator: 'plain', other: { discriminator: { propertyName: 'k' } } },
    };
    expect(normalizeRefs(value, 'schemas/Payment.yaml', cardAlias)).toEqual({
      oneOf: [{ $ref: 'copy:1#/inner' }],
      discriminator: {
        propertyName: 'k',
        mapping: { a: 'copy:1#', b: 'schemas/Bank.yaml#', c: 1, d: 'https://x' },
      },
      properties: { discriminator: 'plain', other: { discriminator: { propertyName: 'k' } } },
    });
  });
});

describe('document validator', () => {
  const document = {
    components: {
      schemas: {
        'a/b': { type: 'object', required: ['x', 'y'], properties: { x: { type: 'string' } } },
        Broken: { type: 'string', pattern: '(' },
      },
    },
  };

  it('addresses a schema by escaped, percent-encoded pointer', () => {
    expect(documentRef('/components/schemas/a~1b')).toBe(
      'https://aspec.invalid/assembled.json#/components/schemas/a~1b',
    );
    expect(documentRef('/paths/~1x~1{id}')).toBe('https://aspec.invalid/assembled.json#/paths/~1x~1%7Bid%7D');
    expect(documentRef('')).toBe('https://aspec.invalid/assembled.json#');
    expect(documentRef('malformed')).toBe('https://aspec.invalid/assembled.json#');
  });

  it('returns sorted unique violations, nothing for a valid value, undefined when the schema does not compile', () => {
    const validator = documentValidator(document);
    expect(validator.validate('/components/schemas/a~1b', { x: 1 })).toEqual([
      { pointer: '', keyword: 'required', property: 'y' },
      { pointer: '/x', keyword: 'type' },
    ]);
    expect(validator.validate('/components/schemas/a~1b', { x: 'a', y: 1 })).toEqual([]);
    expect(validator.validate('/components/schemas/Broken', 'x')).toBeUndefined();
    expect(validator.validate('/components/schemas/Broken', 'x')).toBeUndefined();
  });
});

describe('fixture files', () => {
  it('writes model files with the given version', () => {
    expect(modelFile({ type: 'string' }, 'v2.0')).toContain('v2.0:\n  type: string\n');
  });
});
