import { serializeValue } from '../../src/yaml/serialize.ts';
import type { LinkKind } from '../../src/yaml/header.ts';

/**
 * A small, valid ApiSpecTree used across experiments (canonical bytes).
 * Operations: v1CreateOrder (POST /api/v1/orders), v1GetOrder (GET /api/v1/orders/{orderId}),
 * v1ListOrders (GET /api/v1/orders), onOrderCreated (webhook POST orderCreated).
 * Copy group: V1CreateOrderCustomer (origin) ← V1GetOrderCustomer, V1ListOrdersCustomer.
 */
export function sampleTreeFiles(root = 'api'): Record<string, string> {
  const f: Record<string, string> = {};
  const put = (rel: string, value: unknown, ctx: string, links: { kind: LinkKind; target: string }[] = []) => {
    f[`${root}/${rel}`] = serializeValue(value, ctx, { links });
  };
  f['apispectree.yaml'] = serializeValue({ format: 1, name: 'orders-api', dialect: '3.1', layout: { root } }, 'Opaque');
  put('openapi.yaml', {
    openapi: '3.1.0',
    info: { title: 'Orders API', version: '1.0.0' },
    servers: [{ url: 'https://api.example.com' }],
    tags: [{ name: 'orders' }],
    security: [{ OAuth2: ['orders.read'] }],
  }, 'OpenAPI');
  const errorResponses = {
    '400': { description: 'Bad request', content: { 'application/json': { schema: { $ref: '../../shared/errors/ValidationError.yaml' } } } },
    default: { description: 'Error', content: { 'application/json': { schema: { $ref: '../../shared/errors/Error.yaml' } } } },
  };
  const tenant = { name: 'X-Tenant-Id', in: 'header', required: true, schema: { $ref: '../../shared/types/TenantId.yaml' } };
  put('operations/v1CreateOrder/operation.yaml', {
    'x-apispectree-route': 'POST /api/v1/orders',
    summary: 'Create an order',
    tags: ['orders'],
    parameters: [tenant],
    requestBody: { required: true, content: { 'application/json': { schema: { $ref: './schemas/V1CreateOrderRequest.yaml' } } } },
    responses: {
      '201': {
        description: 'Created',
        content: { 'application/json': { schema: { $ref: './schemas/V1CreateOrderResponse.yaml' }, examples: { default: { $ref: './examples/response-201.application-json.default.yaml' } } } },
        links: { GetOrder: { operationId: 'v1GetOrder', parameters: { orderId: '$response.body#/id' } } },
      },
      ...errorResponses,
    },
    callbacks: {
      statusChanged: {
        '{$request.body#/callbackUrl}': {
          post: {
            operationId: 'v1CreateOrderStatusChanged',
            requestBody: { content: { 'application/json': { schema: { $ref: './schemas/V1CreateOrderStatusEvent.yaml' } } } },
            responses: { '204': { description: 'Acknowledged' } },
          },
        },
      },
    },
  }, 'Operation');
  put('operations/v1CreateOrder/schemas/V1CreateOrderRequest.yaml', {
    type: 'object',
    required: ['customer', 'payment'],
    properties: {
      customer: { $ref: './V1CreateOrderCustomer.yaml' },
      payment: { $ref: './V1CreateOrderPayment.yaml' },
      callbackUrl: { type: 'string', format: 'uri' },
      note: { type: 'string', maxLength: 500 },
    },
  }, 'Schema');
  put('operations/v1CreateOrder/schemas/V1CreateOrderResponse.yaml', {
    type: 'object',
    required: ['id', 'status'],
    properties: { id: { $ref: '../../../shared/types/Uuid.yaml' }, status: { $ref: '../../../shared/enums/OrderStatus.yaml' }, customer: { $ref: './V1CreateOrderCustomer.yaml' } },
  }, 'Schema');
  put('operations/v1CreateOrder/schemas/V1CreateOrderCustomer.yaml', {
    type: 'object',
    required: ['name'],
    properties: { name: { type: 'string', description: 'Full name' }, email: { $ref: '../../../shared/types/Email.yaml' } },
  }, 'Schema', [
    { kind: 'copy', target: '../../v1GetOrder/schemas/V1GetOrderCustomer.yaml' },
    { kind: 'copy', target: '../../v1ListOrders/schemas/V1ListOrdersCustomer.yaml' },
  ]);
  put('operations/v1CreateOrder/schemas/V1CreateOrderPayment.yaml', {
    oneOf: [{ $ref: './V1CreateOrderPaymentCard.yaml' }, { $ref: './V1CreateOrderPaymentBank.yaml' }],
    discriminator: { propertyName: 'kind', mapping: { bank: './V1CreateOrderPaymentBank.yaml', card: './V1CreateOrderPaymentCard.yaml' } },
  }, 'Schema');
  put('operations/v1CreateOrder/schemas/V1CreateOrderPaymentCard.yaml', {
    type: 'object', required: ['kind', 'last4'], properties: { kind: { type: 'string', const: 'card' }, last4: { type: 'string', pattern: '^[0-9]{4}$' } },
  }, 'Schema');
  put('operations/v1CreateOrder/schemas/V1CreateOrderPaymentBank.yaml', {
    type: 'object', required: ['kind', 'iban'], properties: { kind: { type: 'string', const: 'bank' }, iban: { type: 'string' } },
  }, 'Schema');
  put('operations/v1CreateOrder/schemas/V1CreateOrderStatusEvent.yaml', {
    type: 'object', properties: { id: { $ref: '../../../shared/types/Uuid.yaml' }, status: { $ref: '../../../shared/enums/OrderStatus.yaml' } },
  }, 'Schema');
  put('operations/v1CreateOrder/examples/response-201.application-json.default.yaml', {
    summary: 'A created order', value: { id: '6f1c2a54-7c1e-4f7e-9a51-3b1d2c3e4f50', status: 'pending', customer: { name: 'Ada Lovelace' } },
  }, 'Example');

  put('operations/v1GetOrder/operation.yaml', {
    'x-apispectree-route': 'GET /api/v1/orders/{orderId}',
    summary: 'Get an order',
    tags: ['orders'],
    parameters: [{ name: 'orderId', in: 'path', required: true, schema: { $ref: '../../shared/types/Uuid.yaml' } }, tenant],
    responses: { '200': { description: 'The order', content: { 'application/json': { schema: { $ref: './schemas/V1GetOrderResponse.yaml' } } } }, '404': { description: 'Not found', content: { 'application/json': { schema: { $ref: '../../shared/errors/Error.yaml' } } } } },
  }, 'Operation');
  put('operations/v1GetOrder/schemas/V1GetOrderResponse.yaml', {
    type: 'object', required: ['id', 'status'],
    properties: { id: { $ref: '../../../shared/types/Uuid.yaml' }, status: { $ref: '../../../shared/enums/OrderStatus.yaml' }, customer: { $ref: './V1GetOrderCustomer.yaml' } },
  }, 'Schema');
  put('operations/v1GetOrder/schemas/V1GetOrderCustomer.yaml', {
    type: 'object', required: ['name'], properties: { name: { type: 'string', description: 'Full name' }, email: { $ref: '../../../shared/types/Email.yaml' } },
  }, 'Schema', [{ kind: 'copy-of', target: '../../v1CreateOrder/schemas/V1CreateOrderCustomer.yaml' }]);

  put('operations/v1ListOrders/operation.yaml', {
    'x-apispectree-route': 'GET /api/v1/orders',
    summary: 'List orders',
    tags: ['orders'],
    parameters: [
      { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } },
      { name: 'status', in: 'query', schema: { $ref: '../../shared/enums/OrderStatus.yaml' } },
      tenant,
    ],
    responses: { '200': { description: 'Orders', content: { 'application/json': { schema: { $ref: './schemas/V1ListOrdersResponse.yaml' } } } }, ...errorResponses },
  }, 'Operation');
  put('operations/v1ListOrders/schemas/V1ListOrdersResponse.yaml', {
    type: 'object', required: ['items'],
    properties: { items: { type: 'array', items: { $ref: './V1ListOrdersResponseItem.yaml' } }, next: { type: ['string', 'null'] } },
  }, 'Schema');
  put('operations/v1ListOrders/schemas/V1ListOrdersResponseItem.yaml', {
    type: 'object', required: ['id'], properties: { id: { $ref: '../../../shared/types/Uuid.yaml' }, status: { $ref: '../../../shared/enums/OrderStatus.yaml' }, customer: { $ref: './V1ListOrdersCustomer.yaml' } },
  }, 'Schema');
  put('operations/v1ListOrders/schemas/V1ListOrdersCustomer.yaml', {
    type: 'object', required: ['name'], properties: { name: { type: 'string', description: 'Full name' }, email: { $ref: '../../../shared/types/Email.yaml' } },
  }, 'Schema', [{ kind: 'copy-of', target: '../../v1CreateOrder/schemas/V1CreateOrderCustomer.yaml' }]);

  put('operations/onOrderCreated/operation.yaml', {
    'x-apispectree-webhook': 'POST orderCreated',
    summary: 'Order created',
    requestBody: { content: { 'application/json': { schema: { $ref: './schemas/OnOrderCreatedEvent.yaml' } } } },
    responses: { '200': { description: 'Received' } },
  }, 'Operation');
  put('operations/onOrderCreated/schemas/OnOrderCreatedEvent.yaml', {
    type: 'object', properties: { id: { $ref: '../../../shared/types/Uuid.yaml' }, status: { $ref: '../../../shared/enums/OrderStatus.yaml' } },
  }, 'Schema');

  put('shared/enums/OrderStatus.yaml', { type: 'string', enum: ['pending', 'paid', 'shipped', 'cancelled'] }, 'Schema');
  put('shared/enums/ErrorCode.yaml', { type: 'string', enum: ['invalid', 'not_found', 'internal'] }, 'Schema');
  put('shared/types/Uuid.yaml', { type: 'string', format: 'uuid' }, 'Schema');
  put('shared/types/Email.yaml', { type: 'string', format: 'email', maxLength: 254 }, 'Schema');
  put('shared/types/TenantId.yaml', { type: 'string', pattern: '^[a-z0-9-]{3,40}$' }, 'Schema');
  put('shared/errors/Error.yaml', {
    type: 'object', required: ['code', 'message'], properties: { code: { $ref: '../enums/ErrorCode.yaml' }, message: { type: 'string' } },
  }, 'Schema');
  put('shared/errors/ValidationError.yaml', {
    type: 'object', required: ['code', 'errors'], properties: { code: { $ref: '../enums/ErrorCode.yaml' }, errors: { type: 'array', items: { $ref: './FieldError.yaml' } } },
  }, 'Schema');
  put('shared/errors/FieldError.yaml', { type: 'object', required: ['field'], properties: { field: { type: 'string' }, message: { type: 'string' } } }, 'Schema');
  put('shared/securitySchemes/OAuth2.yaml', {
    type: 'oauth2', flows: { clientCredentials: { tokenUrl: 'https://auth.example.com/token', scopes: { 'orders.read': 'Read orders', 'orders.write': 'Write orders' } } },
  }, 'SecurityScheme');
  put('exports/LegacyAuditRecord.yaml', { type: 'object', properties: { at: { type: 'string', format: 'date-time' }, actor: { type: 'string' } } }, 'Schema');
  return f;
}
