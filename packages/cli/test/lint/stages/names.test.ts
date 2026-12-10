import { describe, expect, it } from 'vite-plus/test';
import { brief, endpointFile, modelFile, stageFindings, withFiles } from '../../support/lint.ts';
import { ordersFiles } from '../../support/tree.ts';
import { canonicalPath, NAMES_STAGE } from '../../../src/lint/stages/names.ts';

const shared = ordersFiles('shared');
const ok = { responses: { '200': { description: 'ok' } } };

describe('names stage', () => {
  it('passes the orders trees', async () => {
    expect(await stageFindings(NAMES_STAGE, shared)).toEqual([]);
    expect(await stageFindings(NAMES_STAGE, ordersFiles('isolated'))).toEqual([]);
  });

  it('computes canonical paths', () => {
    expect(canonicalPath('schemas/Order.yaml')).toBeUndefined();
    expect(canonicalPath('schemas/Order Item.yaml')).toBe('schemas/Order%20Item.yaml');
    expect(canonicalPath('schemas/a b/X.yaml')).toBe('schemas/a%20b/X.yaml');
    expect(canonicalPath('schemas/%ZZ.yaml')).toBe('schemas/%25ZZ.yaml');
    expect(canonicalPath('schemas/CON.yaml')).toBe('schemas/%43ON.yaml');
  });

  it('reports names not in canonical encoding (TR-003) with the expected path', async () => {
    const findings = await stageFindings(
      NAMES_STAGE,
      withFiles(shared, { 'schemas/Order Item.yaml': modelFile({ type: 'string' }) }),
    );
    expect(brief(findings)).toEqual(['TR-003 name-encoding schemas/Order Item.yaml ']);
    expect(findings[0]?.expected).toBe('schemas/Order%20Item.yaml');
    expect(findings[0]?.level).toBe('N');
  });

  it('reports paths that collide after ASCII case folding (TR-004)', async () => {
    const files = withFiles(shared, {
      'schemas/money.yaml': modelFile({ type: 'string' }),
      'schemas/Sub/A.yaml': modelFile({ type: 'string' }),
      'schemas/sub/B.yaml': modelFile({ type: 'string' }),
    });
    const findings = await stageFindings(NAMES_STAGE, files);
    expect(brief(findings).filter((line) => line.startsWith('TR-004'))).toEqual([
      'TR-004 case-collision schemas/money.yaml ',
      'TR-004 case-collision schemas/sub ',
    ]);
  });

  it('reports endpoints with the same route or equivalent templates (TR-010)', async () => {
    const files = withFiles(shared, { 'api/orders/getOrderById.yaml': endpointFile('GET /orders/{id}', ok) });
    const findings = (await stageFindings(NAMES_STAGE, files)).filter((finding) => finding.rule === 'TR-010');
    expect(brief(findings)).toEqual(['TR-010 route-collision api/orders/getOrderById.yaml /x-aspec-endpoint']);
    expect(findings[0]?.related).toEqual([{ file: 'api/orders/getOrder.yaml', role: 'same-route' }]);
  });

  it('reports schemas with the same public name (TR-013)', async () => {
    const files = withFiles(shared, {
      'types/Money.yaml': modelFile({ type: 'string' }),
      'schemas/Wrap.yaml': modelFile({ 'x-aspec-schema': 'Order', type: 'object' }),
    });
    expect(brief(await stageFindings(NAMES_STAGE, files))).toEqual([
      'TR-013 file-name types/Money.yaml ',
      'TR-013 marker schemas/Wrap.yaml /v1.0/x-aspec-schema',
    ]);
  });

  it('reports names and paths over the length budget (TR-015)', async () => {
    const long = 'A'.repeat(116);
    const files = withFiles(shared, {
      [`schemas/${long}.yaml`]: modelFile({ type: 'string' }),
      'aspec.yaml': `${shared['aspec.yaml'] ?? ''}layout:\n  clonePrefixLength: 200\n`,
    });
    const findings = await stageFindings(NAMES_STAGE, files);
    const lengths = findings.filter((finding) => finding.rule === 'TR-015');
    expect(lengths.map((f) => f.message.text)).toContain('A file or folder name is longer than 120 bytes.');
    expect(lengths.map((f) => f.message.text)).toContain('The path is longer than 59 characters.');
  });

  it('reports root index drift (TR-016)', async () => {
    const root = (shared['openapi.yaml'] ?? '').replace(
      '$ref: api/orders/getOrder.yaml',
      '$ref: api/orders/other.yaml',
    );
    const findings = await stageFindings(NAMES_STAGE, withFiles(shared, { 'openapi.yaml': root }));
    expect(brief(findings)).toEqual(['TR-016 root-index openapi.yaml ']);
    expect(findings[0]?.level).toBe('N');
    // only the routes that differ, not the whole index twice
    expect([findings[0]?.actual, findings[0]?.expected]).toEqual([
      { paths: { '/orders/{orderId}': { get: { $ref: 'api/orders/other.yaml' } } } },
      { paths: { '/orders/{orderId}': { get: { $ref: 'api/orders/getOrder.yaml' } } } },
    ]);
    const moved = (shared['openapi.yaml'] ?? '').replace('  /orders/{orderId}:\n', '  /orders/{id}:\n');
    const [drift] = await stageFindings(NAMES_STAGE, withFiles(shared, { 'openapi.yaml': moved }));
    expect([drift?.actual, drift?.expected]).toEqual([
      { paths: { '/orders/{id}': { get: { $ref: 'api/orders/getOrder.yaml' } } } },
      { paths: { '/orders/{orderId}': { get: { $ref: 'api/orders/getOrder.yaml' } } } },
    ]);
    expect(await stageFindings(NAMES_STAGE, withFiles(shared, { 'openapi.yaml': null }))).toEqual([]);
    // issues-20: an endpoint file that does not parse has no route to derive; its index entry is not drift
    const broken = withFiles(shared, { 'api/orders/getOrder.yaml': 'x-aspec-endpoint: [\n' });
    expect(await stageFindings(NAMES_STAGE, broken)).toEqual([]);
    const malformed = withFiles(shared, { 'api/x/getX.yaml': endpointFile('get x', ok) });
    expect(brief(await stageFindings(NAMES_STAGE, malformed))).toEqual([]);
  });
});
