import { describe, expect, it } from 'vite-plus/test';
import { applyToDocument, equalityGate } from '../../src/compare/index.ts';

const ok = { '200': { description: 'ok' } };

describe('planned changes on webhooks', () => {
  it('generates an operationId for a webhook operation (route POST <name>)', () => {
    const before = {
      openapi: '3.1.0',
      info: { title: 'T', version: '1' },
      webhooks: { born: { post: { responses: ok } } },
    };
    const after = {
      openapi: '3.1.0',
      info: { title: 'T', version: '1' },
      webhooks: { born: { post: { operationId: 'postBorn', responses: ok } } },
    };
    const planned = [{ type: 'generated-operation-id', route: 'POST born', operationId: 'postBorn' } as const];
    expect(applyToDocument(before, planned).problems).toEqual([]);
    expect(equalityGate({ mode: 'planned', before, after, planned }).equal).toBe(true);
  });

  it('renames a security scheme in webhook operations', () => {
    const doc = {
      openapi: '3.1.0',
      info: { title: 'T', version: '1' },
      webhooks: { born: { post: { security: [{ old: [] }], responses: ok } } },
    };
    const result = applyToDocument(doc, [{ type: 'rename', kind: 'scheme', from: 'old', to: 'new' }]);
    expect(result.doc['webhooks']).toEqual({ born: { post: { security: [{ new: [] }], responses: ok } } });
  });
});
