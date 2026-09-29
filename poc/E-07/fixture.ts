/** E-07 tree: the sample tree plus a path-info-only entry, a sharing exception, an export reference and two example bindings. */
import { serializeValue } from '../../src/yaml/serialize.ts';
import { parseYaml, toValue } from '../../src/yaml/parse.ts';
import { sampleTreeFiles } from '../../test/harness/sampleTree.ts';

export function e07TreeFiles(): Record<string, string> {
  const f = sampleTreeFiles();
  const root = toValue(parseYaml(f['api/openapi.yaml']!)) as Record<string, unknown>;
  root['x-apispectree-paths'] = {
    '/api/v1/health': { summary: 'Health probe', description: 'Path Item without operations.' },
    '/api/v1/orders': { summary: 'Orders collection' },
  };
  f['api/openapi.yaml'] = serializeValue(root, 'OpenAPI');
  f['apispectree.yaml'] = serializeValue({ format: 1, name: 'orders-api', dialect: '3.1', layout: { root: 'api' }, sharing: { exceptions: [{ name: 'Money', reason: 'Shared money type until v2', expires: '2027-12-31' }] }, package: { npm: '@acme/orders-api' } }, 'Opaque');
  f['api/shared/schemas/Money.yaml'] = serializeValue({ type: 'object', required: ['amount', 'currency'], properties: { amount: { type: 'string', pattern: '^[0-9]+\\.[0-9]{2}$' }, currency: { type: 'string', minLength: 3, maxLength: 3 } } }, 'Schema');
  const req = toValue(parseYaml(f['api/operations/v1CreateOrder/schemas/V1CreateOrderRequest.yaml']!)) as { properties: Record<string, unknown> };
  req.properties.total = { $ref: '../../../shared/schemas/Money.yaml' };
  f['api/operations/v1CreateOrder/schemas/V1CreateOrderRequest.yaml'] = serializeValue(req, 'Schema');
  // an export that references a shared type
  f['api/exports/LegacyAuditRecord.yaml'] = serializeValue({ type: 'object', properties: { at: { type: 'string', format: 'date-time' }, actor: { type: 'string' }, tenant: { $ref: '../shared/types/TenantId.yaml' } }, 'x-internal-note': 'kept for partners' }, 'Schema');
  // two example bindings on a local schema (materialized in binding order)
  const cust = parseYaml(f['api/operations/v1CreateOrder/schemas/V1CreateOrderCustomer.yaml']!);
  const cv = toValue(cust) as Record<string, unknown>;
  cv['x-apispectree-examples'] = ['../examples/schema.V1CreateOrderCustomer.second.yaml', '../examples/schema.V1CreateOrderCustomer.first.yaml'];
  f['api/operations/v1CreateOrder/schemas/V1CreateOrderCustomer.yaml'] = serializeValue(cv, 'Schema', cust.header);
  f['api/operations/v1CreateOrder/examples/schema.V1CreateOrderCustomer.first.yaml'] = serializeValue({ summary: 'First', value: { name: 'Grace Hopper' } }, 'Example');
  f['api/operations/v1CreateOrder/examples/schema.V1CreateOrderCustomer.second.yaml'] = serializeValue({ summary: 'Second', value: { name: 'Alan Turing', email: 'alan@example.com' } }, 'Example');
  return f;
}
