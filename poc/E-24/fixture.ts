/**
 * Upstream contract fixture for E-24/E-25: a small orders API as a plain OpenAPI 3.1 document (object form), with
 * helpers to mutate it like an upstream release would.
 */
import { stringify } from 'yaml';

export type Doc = Record<string, any>;

export function upstreamDoc(): Doc {
  const json = (schema: unknown) => ({ 'application/json': { schema } });
  const ref = (n: string) => ({ $ref: `#/components/schemas/${n}` });
  return {
    openapi: '3.1.0',
    info: { title: 'Orders API', version: '1.0.0' },
    servers: [{ url: 'https://api.example.com' }],
    paths: {
      '/orders': {
        get: {
          operationId: 'listOrders', summary: 'List orders',
          parameters: [{ name: 'status', in: 'query', schema: ref('OrderStatus') }, { name: 'limit', in: 'query', schema: { type: 'integer', maximum: 100 } }],
          responses: { '200': { description: 'Orders', content: json({ type: 'array', items: ref('Order') }) }, default: { description: 'Error', content: json(ref('Error')) } },
        },
        post: {
          operationId: 'createOrder', summary: 'Create an order',
          requestBody: { required: true, content: json(ref('NewOrder')) },
          responses: { '201': { description: 'Created', content: json(ref('Order')) }, '400': { description: 'Invalid', content: json(ref('ValidationError')) } },
        },
      },
      '/orders/{id}': {
        get: {
          operationId: 'getOrder', summary: 'Get an order',
          parameters: [{ name: 'id', in: 'path', required: true, schema: ref('Uuid') }],
          responses: { '200': { description: 'The order', content: json(ref('Order')) }, '404': { description: 'Not found', content: json(ref('Error')) } },
        },
        delete: {
          operationId: 'deleteOrder', summary: 'Delete an order',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { default: { description: 'Outcome', content: json(ref('Problem')) } },
        },
      },
    },
    components: {
      schemas: {
        Order: { type: 'object', required: ['id'], properties: { id: ref('Uuid'), status: ref('OrderStatus'), customer: ref('Customer'), note: { type: 'string', description: 'Free text note', maxLength: 500 }, address: { type: 'object', properties: { street: { type: 'string' }, city: { type: 'string' }, zip: { type: 'string' }, country: { type: 'string' }, region: { type: 'string' } } } } },
        NewOrder: { type: 'object', required: ['customer'], properties: { customer: ref('Customer'), note: { type: 'string', maxLength: 500 } } },
        Customer: { type: 'object', required: ['name'], properties: { name: { type: 'string', description: 'Full name' }, email: { type: 'string', format: 'email' } } },
        OrderStatus: { type: 'string', enum: ['pending', 'paid', 'shipped'] },
        Uuid: { type: 'string', format: 'uuid' },
        Error: { type: 'object', required: ['code'], properties: { code: { type: 'string' }, message: { type: 'string' } } },
        ValidationError: { type: 'object', properties: { code: { type: 'string' }, errors: { type: 'array', items: ref('FieldError') } } },
        FieldError: { type: 'object', properties: { field: { type: 'string' }, message: { type: 'string' } } },
        Problem: { type: 'object', properties: { title: { type: 'string' }, status: { type: 'integer' } } },
        AuditRecord: { type: 'object', properties: { at: { type: 'string', format: 'date-time' }, actor: { type: 'string' } } },
      },
    },
  };
}

export const yamlOf = (d: Doc): string => stringify(d, { aliasDuplicateObjects: false });
