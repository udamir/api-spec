import { describe, expect, it } from 'vite-plus/test';
import {
  DEFAULT_LAYOUT,
  endpointFolder,
  endpointPath,
  endpointRoute,
  fileNameOf,
  fitsNameBudget,
  formatRoute,
  generateOperationIds,
  nameOfFile,
  normalizeFolder,
  parsePathRoute,
  parseWebhookRoute,
  pascalCase,
  pathBudget,
  resourceOperationId,
  routeKey,
  singularWord,
  strippedSegments,
  treeFolderOf,
  words,
  type Route,
} from './index.ts';

const cbridge = { apiFolder: 'api', stripApiPathPrefix: '/api/{version}/' };
const get = (path: string): Route => ({ kind: 'path', method: 'GET', path });

describe('routes', () => {
  it('parses and formats endpoint markers', () => {
    expect(parsePathRoute('GET /orders/{id}')).toEqual(get('/orders/{id}'));
    expect(parseWebhookRoute('POST orderShipped')).toEqual({ kind: 'webhook', method: 'POST', name: 'orderShipped' });
    for (const bad of ['get /x', 'GET x', 'GET', 'GET  /x', 'FETCH /x', 'GET /x ', ' GET /x'])
      expect(parsePathRoute(bad), bad).toBeUndefined();
    expect(parseWebhookRoute('POST')).toBeUndefined();
    expect(formatRoute(get('/a'))).toBe('GET /a');
    expect(formatRoute({ kind: 'webhook', method: 'POST', name: 'n' })).toBe('POST n');
    expect(routeKey(get('/a/{id}/b/{x}'))).toBe('GET /a/{}/b/{}');
    expect(routeKey({ kind: 'webhook', method: 'POST', name: 'n' })).toBe('webhook POST n');
  });

  it('reads the route of an endpoint value', () => {
    expect(endpointRoute({ 'x-aspec-endpoint': 'GET /a' })).toEqual(get('/a'));
    expect(endpointRoute({ 'x-aspec-webhook': 'POST n' })).toMatchObject({ kind: 'webhook' });
    expect(endpointRoute({ summary: 'x' })).toBeUndefined();
    expect(endpointRoute('x')).toBeUndefined();
    expect(endpointRoute({ 'x-aspec-endpoint': 'GET /a', 'x-aspec-webhook': 'POST n' })).toBe('malformed');
    expect(endpointRoute({ 'x-aspec-endpoint': 'nope' })).toBe('malformed');
    expect(endpointRoute({ 'x-aspec-endpoint': 1 })).toBe('malformed');
    expect(endpointRoute({ 'x-aspec-webhook': 1 })).toBe('malformed');
  });
});

describe('placement', () => {
  it('places endpoints by route after the stripped prefix (AD §4.3 rule 2)', () => {
    expect(endpointFolder(get('/api/v1/core/symbols/{core_symbol_id}'), cbridge)).toBe('api/core/symbols');
    expect(endpointFolder(get('/api/v2/core/symbols'), cbridge)).toBe('api/core/symbols');
    expect(endpointFolder(get('/health'), cbridge)).toBe('api/health');
    expect(endpointFolder(get('/api'), cbridge)).toBe('api/api');
    expect(endpointFolder(get('/'), DEFAULT_LAYOUT)).toBe('api/_root');
    expect(endpointFolder(get('/{id}'), DEFAULT_LAYOUT)).toBe('api/_root');
    expect(endpointFolder(get('/a b/c'), DEFAULT_LAYOUT)).toBe('api/a%20b/c');
    expect(endpointFolder({ kind: 'webhook', method: 'POST', name: 'x' }, DEFAULT_LAYOUT)).toBe('api/_webhooks');
    expect(endpointPath(get('/orders'), 'listOrders', DEFAULT_LAYOUT)).toBe('api/orders/listOrders.yaml');
    expect(strippedSegments('/api/v1/x', '/api/v1/')).toEqual(['x']);
    expect(strippedSegments('/api/v1/x', '')).toEqual(['api', 'v1', 'x']);
  });

  it('knows the tree folders', () => {
    expect(normalizeFolder('/api/')).toBe('api');
    expect(treeFolderOf('openapi.yaml', DEFAULT_LAYOUT)).toBe('root');
    expect(treeFolderOf('api/a/b.yaml', DEFAULT_LAYOUT)).toBe('api');
    expect(treeFolderOf('schemas/a.yaml', DEFAULT_LAYOUT)).toBe('schemas');
    expect(treeFolderOf('examples/a.yaml', DEFAULT_LAYOUT)).toBe('examples');
    expect(treeFolderOf('securitySchemes/a.yaml', DEFAULT_LAYOUT)).toBe('securitySchemes');
    expect(treeFolderOf('types/a.yaml', DEFAULT_LAYOUT)).toBe('types');
    expect(treeFolderOf('migrations/a.yaml', DEFAULT_LAYOUT)).toBeUndefined();
    expect(treeFolderOf('aspec.yaml', DEFAULT_LAYOUT)).toBeUndefined();
    expect(treeFolderOf('apis/a.yaml', DEFAULT_LAYOUT)).toBeUndefined();
  });
});

describe('names', () => {
  it('encodes file names', () => {
    expect(fileNameOf('Interval type')).toBe('Interval%20type.yaml');
    expect(nameOfFile('schemas/Interval%20type.yaml')).toBe('Interval type');
    expect(nameOfFile('a/.yaml')).toBeUndefined();
    expect(nameOfFile('a/b.yml')).toBeUndefined();
    expect(nameOfFile('a/%E0.yaml')).toBeUndefined();
    expect(pathBudget(60)).toBe(199);
    expect(fitsNameBudget('a'.repeat(115))).toBe(true);
    expect(fitsNameBudget('a'.repeat(116))).toBe(false);
  });

  it('splits words and builds PascalCase', () => {
    expect(words('core_symbol-id')).toEqual(['core', 'symbol', 'id']);
    expect(words('getAPIKeys2fa')).toEqual(['get', 'APIKeys2fa']);
    expect(pascalCase('core_symbol_id')).toBe('CoreSymbolId');
    expect(singularWord('symbols')).toBe('symbol');
    expect(singularWord('policies')).toBe('policy');
    expect(singularWord('POLICIES')).toBe('POLICY');
    expect(singularWord('addresses')).toBe('address');
    expect(singularWord('boxes')).toBe('box');
    expect(singularWord('status')).toBe('status');
    expect(singularWord('ies')).toBe('ie');
    expect(singularWord('data')).toBe('data');
  });

  it('generates operationIds by the resource rule (AD §8.3 step 5)', () => {
    expect(resourceOperationId('DELETE', '/api/v1/core/symbols/{symbol_id}')).toBe('deleteApiV1CoreSymbol');
    expect(resourceOperationId('GET', '/api/v1/core/symbols')).toBe('getApiV1CoreSymbols');
    expect(resourceOperationId('GET', '/')).toBe('get');
    const generated = generateOperationIds([
      { method: 'PUT', path: '/profiles/routing' },
      { method: 'PUT', path: '/profiles/routing/{id}' },
      { method: 'GET', path: '/a' },
      { method: 'GET', path: '/A' },
      { method: 'GET', path: '/b' },
    ]);
    expect(generated).toEqual({
      ids: ['putProfilesRouting', 'putProfilesRoutingById', 'getA', 'getA', 'getB'],
      duplicates: ['getA'],
    });
  });
});
