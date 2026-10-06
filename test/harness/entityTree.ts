import { serializeValue } from '../../src/yaml/serialize.ts';
import { rootContextForKind } from '../../src/oas/context.ts';
import { classifyModel } from '../../src/layout/tree.ts';

/**
 * A small, valid entity-model tree (EMD §3) in the `paths` layout, used across the entity-model experiments (E-32+).
 *
 * Entities: Schedule, CoreSymbol (relation scheduleId → Schedule), Lp, LpSymbol (relations lpId → Lp, symbolId → CoreSymbol).
 * Views: Schedule/{summary,read}, CoreSymbol/{read,summary,create,update}, Lp/{read,create}, LpSymbol/{read,create}.
 * Operations (`/api` stripped, pathsDir `paths`): list/create/get/update/delete core symbols, list schedules,
 * list/create LP symbols. Non-entity payload: the core-symbol list envelope in `_schemas/`.
 * Shared: `shared/errors/CpError.yaml`, `shared/enums/SymbolGroupKind.yaml`. Examples: `model/CoreSymbol/examples.yaml`,
 * `model/Schedule/examples.yaml`.
 */
export function entityTreeFiles(root = 'api'): Record<string, string> {
  const f: Record<string, string> = {};
  const put = (rel: string, value: unknown) => {
    const kind = rel === 'openapi.yaml' ? 'root' : rel.startsWith('model/') ? classifyModel(rel).kind : rel.startsWith('shared/errors/') ? 'shared-error' : rel.startsWith('shared/enums/') ? 'shared-enum' : rel.includes('/_schemas/') ? 'local-schema' : 'operation';
    f[`${root}/${rel}`] = serializeValue(value, rootContextForKind(kind), {});
  };
  f['aspec.yaml'] = serializeValue({ format: 1, name: 'control-plane-api', dialect: '3.1', layout: { root, style: 'paths', pathsDir: 'paths', stripPathPrefix: '/api', rootIndex: false } }, 'Opaque');
  put('openapi.yaml', { openapi: '3.1.0', info: { title: 'Control Plane API', version: '1.0.0' }, servers: [{ url: 'https://cp.example.com' }], tags: [{ name: 'symbols' }, { name: 'schedules' }, { name: 'lps' }] });

  // shared
  put('shared/errors/CpError.yaml', { type: 'object', required: ['code', 'message'], properties: { code: { type: 'string' }, message: { type: 'string' }, params: { type: 'object', additionalProperties: { type: 'string' } } } });
  put('shared/enums/SymbolGroupKind.yaml', { type: 'string', enum: ['fx', 'metals', 'crypto'] });

  // entities
  const id = { type: 'integer', minimum: 1, readOnly: true };
  put('model/Schedule/Schedule.yaml', {
    'x-aspec-entity': { name: 'Schedule' },
    title: 'Trading schedule', type: 'object',
    properties: { id, name: { type: 'string', minLength: 1, maxLength: 64 }, timezone: { type: 'string', maxLength: 64 } },
  });
  put('model/Schedule/views/summary.yaml', { allOf: [{ $ref: '../Schedule.yaml' }, { required: ['id', 'name'], properties: { timezone: false } }] });
  put('model/Schedule/views/read.yaml', { allOf: [{ $ref: '../Schedule.yaml' }, { required: ['id', 'name', 'timezone'] }] });
  put('model/Schedule/examples.yaml', { fxWeek: { id: 7, name: 'FX week', timezone: 'Europe/London' } });

  put('model/CoreSymbol/CoreSymbol.yaml', {
    'x-aspec-entity': { name: 'CoreSymbol' },
    title: 'Core symbol', type: 'object',
    properties: {
      id,
      name: { type: 'string', minLength: 1, maxLength: 64, description: 'Unique per tenant, case-insensitive' },
      symbolGroup: { $ref: '../../shared/enums/SymbolGroupKind.yaml' },
      baseAsset: { type: 'string', minLength: 1, maxLength: 64 },
      quoteAsset: { type: 'string', minLength: 1, maxLength: 64 },
      volumeDigits: { type: 'integer', minimum: 0, maximum: 20 },
      priceDigits: { type: 'integer', minimum: 0, maximum: 20 },
      scheduleId: { type: 'integer', minimum: 1, 'x-aspec-relation': 'Schedule' },
      updatedAt: { type: 'integer', format: 'int64', readOnly: true, description: 'Unix time' },
    },
  });
  put('model/CoreSymbol/views/read.yaml', { allOf: [{ $ref: '../CoreSymbol.yaml' }, { required: ['id', 'name', 'symbolGroup', 'baseAsset', 'quoteAsset', 'volumeDigits', 'priceDigits'], properties: { schedule: { $ref: '../../Schedule/views/summary.yaml' } } }] });
  put('model/CoreSymbol/views/summary.yaml', { allOf: [{ $ref: '../CoreSymbol.yaml' }, { required: ['id', 'name'], properties: { baseAsset: false, quoteAsset: false, volumeDigits: false, priceDigits: false, scheduleId: false, updatedAt: false, symbolGroup: false } }] });
  put('model/CoreSymbol/views/create.yaml', { allOf: [{ $ref: '../CoreSymbol.yaml' }, { required: ['name', 'baseAsset', 'quoteAsset', 'volumeDigits', 'priceDigits'], properties: { scheduleId: false, priceDigits: { maximum: 5 } } }] });
  put('model/CoreSymbol/views/update.yaml', { allOf: [{ $ref: '../CoreSymbol.yaml' }, { properties: { priceDigits: { maximum: 5 } } }] });
  put('model/CoreSymbol/examples.yaml', {
    eurusd: { id: 1, name: 'EURUSD', symbolGroup: 'fx', baseAsset: 'EUR', quoteAsset: 'USD', volumeDigits: 2, priceDigits: 5, scheduleId: 7, updatedAt: 1759276800 },
    btcusd: { id: 2, name: 'BTCUSD', symbolGroup: 'crypto', baseAsset: 'BTC', quoteAsset: 'USD', volumeDigits: 8, priceDigits: 2, scheduleId: 7, updatedAt: 1759276800 },
  });

  put('model/Lp/Lp.yaml', { 'x-aspec-entity': { name: 'Lp' }, title: 'Liquidity provider', type: 'object', properties: { id, name: { type: 'string', minLength: 1, maxLength: 64 }, enabled: { type: 'boolean' } } });
  put('model/Lp/views/read.yaml', { allOf: [{ $ref: '../Lp.yaml' }, { required: ['id', 'name', 'enabled'] }] });
  put('model/Lp/views/create.yaml', { allOf: [{ $ref: '../Lp.yaml' }, { required: ['name'] }] });

  put('model/LpSymbol/LpSymbol.yaml', {
    'x-aspec-entity': { name: 'LpSymbol' }, title: 'LP symbol mapping', type: 'object',
    properties: { id, lpId: { type: 'integer', minimum: 1, readOnly: true, 'x-aspec-relation': 'Lp' }, symbolId: { type: 'integer', minimum: 1, 'x-aspec-relation': 'CoreSymbol' }, lpSymbolName: { type: 'string', maxLength: 64 }, markup: { type: 'number', minimum: 0 } },
  });
  put('model/LpSymbol/views/read.yaml', { allOf: [{ $ref: '../LpSymbol.yaml' }, { required: ['id', 'lpId', 'symbolId', 'lpSymbolName'], properties: { symbol: { $ref: '../../CoreSymbol/views/summary.yaml' } } }] });
  put('model/LpSymbol/views/create.yaml', { allOf: [{ $ref: '../LpSymbol.yaml' }, { required: ['symbolId', 'lpSymbolName'] }] });

  // operations (paths layout: api/paths/<segments>/<operationId>.yaml)
  const up = (n: number) => '../'.repeat(n);
  const symDir = 'paths/v1/core/symbols';
  const m4 = up(4);
  const errAt = (prefix: string, code: string, description: string) => ({ [code]: { description, content: { 'application/json': { schema: { $ref: `${prefix}shared/errors/CpError.yaml` } } } } });
  const err = (code: string, description: string) => errAt(m4, code, description);
  const json = (ref: string) => ({ 'application/json': { schema: { $ref: ref } } });
  const symbolId = { name: 'symbol_id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } };
  put(`${symDir}/_schemas/CoreSymbolList.yaml`, { type: 'object', required: ['symbols', 'totalCount'], properties: { symbols: { type: 'array', items: { $ref: `${up(5)}model/CoreSymbol/views/summary.yaml` } }, totalCount: { type: 'integer', minimum: 0 } } });
  put(`${symDir}/getApiV1CoreSymbols.yaml`, {
    'x-aspec-route': 'GET /api/v1/core/symbols', summary: 'List core symbols', tags: ['symbols'],
    parameters: [
      { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 1000 } },
      { name: 'skip', in: 'query', schema: { type: 'integer', minimum: 0 } },
      { name: 'sort', in: 'query', schema: { type: 'string' } },
      { name: 'search', in: 'query', schema: { type: 'string' } },
    ],
    responses: { '200': { description: 'Symbols', content: json('./_schemas/CoreSymbolList.yaml') }, ...err('400', 'Bad request') },
  });
  put(`${symDir}/postApiV1CoreSymbols.yaml`, {
    'x-aspec-route': 'POST /api/v1/core/symbols', summary: 'Create a core symbol', tags: ['symbols'],
    requestBody: { required: true, content: json(`${m4}model/CoreSymbol/views/create.yaml`) },
    responses: { '201': { description: 'Created', content: json(`${m4}model/CoreSymbol/views/read.yaml`) }, ...err('400', 'Bad request') },
  });
  put(`${symDir}/getApiV1CoreSymbol.yaml`, {
    'x-aspec-route': 'GET /api/v1/core/symbols/{symbol_id}', summary: 'Get a core symbol', tags: ['symbols'], parameters: [symbolId],
    responses: { '200': { description: 'Symbol', content: json(`${m4}model/CoreSymbol/views/read.yaml`) }, ...err('404', 'Not found') },
  });
  put(`${symDir}/putApiV1CoreSymbol.yaml`, {
    'x-aspec-route': 'PUT /api/v1/core/symbols/{symbol_id}', summary: 'Update a core symbol', tags: ['symbols'], parameters: [symbolId],
    requestBody: { required: true, content: json(`${m4}model/CoreSymbol/views/update.yaml`) },
    responses: { '200': { description: 'Updated', content: json(`${m4}model/CoreSymbol/views/read.yaml`) }, ...err('400', 'Bad request'), ...err('404', 'Not found') },
  });
  put(`${symDir}/deleteApiV1CoreSymbol.yaml`, {
    'x-aspec-route': 'DELETE /api/v1/core/symbols/{symbol_id}', summary: 'Delete a core symbol', tags: ['symbols'], parameters: [symbolId],
    responses: { '204': { description: 'Deleted' }, ...err('404', 'Not found') },
  });
  const m3 = up(3);
  put('paths/v1/schedules/getApiV1Schedules.yaml', {
    'x-aspec-route': 'GET /api/v1/schedules', summary: 'List schedules', tags: ['schedules'],
    responses: { '200': { description: 'Schedules', content: { 'application/json': { schema: { type: 'array', items: { $ref: `${m3}model/Schedule/views/summary.yaml` } } } } } },
  });
  const lpId = { name: 'lp_id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } };
  put('paths/v1/lps/symbols/getApiV1LpsSymbols.yaml', {
    'x-aspec-route': 'GET /api/v1/lps/{lp_id}/symbols', summary: 'List LP symbols', tags: ['lps'], parameters: [lpId],
    responses: { '200': { description: 'LP symbols', content: { 'application/json': { schema: { type: 'array', items: { $ref: `${m4}model/LpSymbol/views/read.yaml` } } } } }, ...err('404', 'Not found') },
  });
  put('paths/v1/lps/symbols/postApiV1LpsSymbols.yaml', {
    'x-aspec-route': 'POST /api/v1/lps/{lp_id}/symbols', summary: 'Add an LP symbol', tags: ['lps'], parameters: [lpId],
    requestBody: { required: true, content: json(`${m4}model/LpSymbol/views/create.yaml`) },
    responses: { '201': { description: 'Created', content: json(`${m4}model/LpSymbol/views/read.yaml`) }, ...err('400', 'Bad request') },
  });
  put('paths/v1/lps/getApiV1Lps.yaml', {
    'x-aspec-route': 'GET /api/v1/lps', summary: 'List LPs', tags: ['lps'],
    responses: { '200': { description: 'LPs', content: { 'application/json': { schema: { type: 'array', items: { $ref: `${m3}model/Lp/views/read.yaml` } } } } } },
  });
  put('paths/v1/lps/postApiV1Lps.yaml', {
    'x-aspec-route': 'POST /api/v1/lps', summary: 'Create an LP', tags: ['lps'],
    requestBody: { required: true, content: json(`${m3}model/Lp/views/create.yaml`) },
    responses: { '201': { description: 'Created', content: json(`${m3}model/Lp/views/read.yaml`) }, ...errAt(m3, '400', 'Bad request') },
  });
  return f;
}
