/**
 * The entity-model POC use cases (EMD POC tasks §3.2: UC-04 to UC-13, UC-29, UC-31 to UC-41) written as migrations on
 * the entity tree (test/harness/entityTree.ts). A use case is a sequence of migrations (each applied before the next);
 * flow use cases (rebase, conflicts, CI) name the experiment that runs the flow.
 */
type C = [string, string, Record<string, unknown>];

export interface UseCase { id: string; title: string; migrations: C[][]; flow?: string; expectErrors?: string[] }

const json = (schema: unknown) => ({ 'application/json': { schema } });
const symbolId = { name: 'symbol_id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } };

export const USE_CASES: UseCase[] = [
  { id: 'UC-04', title: 'Add an endpoint that uses an existing view', migrations: [[
    ['c1', 'createEndpoint', { route: 'GET /api/v1/core/symbols/{symbol_id}/summary', operationId: 'getApiV1CoreSymbolSummary', operation: { summary: 'Symbol summary', tags: ['symbols'], parameters: [symbolId], responses: { '200': { description: 'Summary', content: json({ $view: 'CoreSymbol/summary' }) } } } }],
  ]] },
  { id: 'UC-05', title: 'Add an endpoint that needs a new view of an existing entity', migrations: [[
    ['c1', 'createView', { view: 'CoreSymbol/pricing', required: ['id', 'priceDigits'], exclude: ['baseAsset', 'quoteAsset', 'scheduleId', 'updatedAt', 'symbolGroup', 'volumeDigits'] }],
    ['c2', 'createEndpoint', { route: 'GET /api/v1/core/symbols/{symbol_id}/pricing', operationId: 'getApiV1CoreSymbolPricing', operation: { summary: 'Symbol pricing', tags: ['symbols'], parameters: [symbolId], responses: { '200': { description: 'Pricing', content: json({ $view: 'CoreSymbol/pricing' }) } } } }],
  ]] },
  { id: 'UC-06', title: 'Add an endpoint for a new entity', migrations: [[
    ['c1', 'createEntity', { entity: 'Venue', schema: { title: 'Trading venue', type: 'object', properties: { id: { type: 'integer', minimum: 1, readOnly: true }, name: { type: 'string', maxLength: 64 } } }, views: { read: { required: ['id', 'name'] }, create: { required: ['name'] } }, examples: { lmax: { id: 1, name: 'LMAX' } } }],
    ['c2', 'createEndpoint', { route: 'GET /api/v1/venues', operationId: 'getApiV1Venues', operation: { summary: 'List venues', tags: ['venues'], responses: { '200': { description: 'Venues', content: json({ type: 'array', items: { $view: 'Venue/read' } }) } } } }],
    ['c3', 'createEndpoint', { route: 'POST /api/v1/venues', operationId: 'postApiV1Venues', operation: { summary: 'Create a venue', tags: ['venues'], requestBody: { required: true, content: json({ $view: 'Venue/create' }) }, responses: { '201': { description: 'Created', content: json({ $view: 'Venue/read' }) } } } }],
    ['c4', 'setTags', { tags: [{ name: 'symbols' }, { name: 'schedules' }, { name: 'lps' }, { name: 'venues' }] }],
  ]] },
  { id: 'UC-07', title: 'Change one endpoint only (override)', migrations: [[
    ['c1', 'changeEndpoint', { endpoint: 'PUT /api/v1/core/symbols/{symbol_id}', ops: [{ setRequestBody: { required: true, content: json({ allOf: [{ $view: 'CoreSymbol/update' }, { properties: { priceDigits: { maximum: 4 } } }] }) } }] }],
  ]] },
  { id: 'UC-08', title: 'Change a concept everywhere (entity edit)', migrations: [[['c1', 'loosenField', { entity: 'CoreSymbol', field: 'name', set: { maxLength: 128 } }]]] },
  { id: 'UC-09', title: 'Add a field that only some endpoints expose', migrations: [[
    ['c1', 'addField', { entity: 'CoreSymbol', field: 'description', schema: { type: 'string', maxLength: 512 }, in: ['CoreSymbol/read', 'CoreSymbol/create'] }],
    ['c2', 'setExample', { entity: 'CoreSymbol', record: 'eurusd', path: '/description', value: 'Euro vs US dollar' }],
  ]] },
  { id: 'UC-10', title: 'Make a field required, tighten or loosen a constraint, change a type', migrations: [[
    ['c1', 'requireField', { view: 'CoreSymbol/read', field: 'updatedAt' }],
    ['c2', 'tightenInView', { view: 'Lp/read', field: 'name', set: { minLength: 1 } }],
    ['c3', 'loosenField', { entity: 'LpSymbol', field: 'lpSymbolName', set: { maxLength: 128 } }],
    ['c4', 'changeField', { entity: 'LpSymbol', field: 'markup', schema: { type: 'number', minimum: 0, multipleOf: 0.0001 } }],
  ]] },
  { id: 'UC-11', title: 'Deprecate and remove a field', migrations: [
    [['c1', 'deprecateField', { entity: 'CoreSymbol', field: 'volumeDigits' }]],
    [['c1', 'excludeField', { view: 'CoreSymbol/read', field: 'volumeDigits' }], ['c2', 'excludeField', { view: 'CoreSymbol/create', field: 'volumeDigits' }], ['c3', 'excludeField', { view: 'CoreSymbol/update', field: 'volumeDigits' }], ['c4', 'removeField', { entity: 'CoreSymbol', field: 'volumeDigits' }]],
  ] },
  { id: 'UC-12', title: 'Rename an entity, a view or a field; move an operation', migrations: [[
    ['c1', 'renameEntity', { from: 'Lp', to: 'LiquidityProvider' }],
    ['c2', 'renameField', { entity: 'LpSymbol', from: 'lpSymbolName', to: 'externalName' }],
    ['c3', 'moveEndpoint', { endpoint: 'GET /api/v1/schedules', to: 'GET /api/v1/trading/schedules' }],
    ['c4', 'renameView', { view: 'Schedule/summary', to: 'brief' }],
  ]] },
  { id: 'UC-13', title: 'Delete an endpoint, a view or an entity', migrations: [[
    ['c1', 'removeEndpoint', { endpoint: 'GET /api/v1/lps', force: true }],
    ['c2', 'deleteView', { view: 'Schedule/read' }],
    ['c3', 'createEntity', { entity: 'Scratch', schema: { type: 'object', properties: { id: { type: 'integer' } } } }],
    ['c4', 'deleteEntity', { entity: 'Scratch' }],
  ]] },
  { id: 'UC-29', title: 'Start API v2 with incompatible entity changes', migrations: [[
    ['c1', 'forkEntity', { entity: 'CoreSymbol', to: 'v2' }],
    ['c2', 'changeField', { entity: 'CoreSymbolV2', field: 'id', schema: { type: 'string', format: 'uuid', readOnly: true } }],
    ['c3', 'versionEndpoint', { endpoint: 'GET /api/v1/core/symbols/{symbol_id}' }],
    ['c4', 'changeEndpoint', { endpoint: 'GET /api/v2/core/symbols/{symbol_id}', ops: [{ changeResponse: { status: '200', response: { description: 'Symbol', content: json({ $view: 'CoreSymbolV2/read' }) } } }] }],
    ['c5', 'setExample', { entity: 'CoreSymbolV2', record: 'eurusd', path: '/id', value: '3f1c0d6e-0b1a-4c56-9a1e-1d2c3b4a5f60' }],
    ['c6', 'setExample', { entity: 'CoreSymbolV2', record: 'btcusd', path: '/id', value: '7b9e2a41-5c3d-4e8f-a1b2-c3d4e5f60718' }],
  ]] },
  { id: 'UC-31', title: 'Sunny day: LB-123 symbol description (the §3 example)', migrations: [[
    ['c1', 'addField', { entity: 'CoreSymbol', field: 'description', schema: { type: 'string', maxLength: 512 }, in: [] }],
    ['c2', 'exposeField', { view: 'CoreSymbol/read', field: 'description' }],
    ['c3', 'setExample', { entity: 'CoreSymbol', record: 'eurusd', path: '/description', value: 'Euro vs US dollar' }],
    ['c4', 'versionEndpoint', { endpoint: 'GET /api/v1/core/symbols', to: 'v2' }],
    ['c5', 'jsonPatch', { file: 'paths/v2/core/symbols/getApiV2CoreSymbols.yaml', ops: [{ op: 'test', path: '/parameters/@[in=query,name=limit]/schema/maximum', value: 1000 }, { op: 'replace', path: '/parameters/@[in=query,name=limit]/schema/maximum', value: 100 }] }],
  ]] },
  { id: 'UC-32', title: 'Breaking change: v2 endpoint created, v1 stays and is deprecated', migrations: [[
    ['c1', 'versionEndpoint', { endpoint: 'GET /api/v1/core/symbols' }],
    ['c2', 'changeEndpoint', { endpoint: 'GET /api/v2/core/symbols', ops: [{ changeParameter: { in: 'query', name: 'limit', set: { schema: { maximum: 100 } } } }] }],
  ]] },
  { id: 'UC-33', title: 'Breaking entity change split into a non-breaking entity change plus v2 views', migrations: [[
    ['c1', 'addField', { entity: 'CoreSymbol', field: 'isin', schema: { type: 'string', maxLength: 12 }, in: [] }],
    ['c2', 'createView', { view: 'CoreSymbol/v2/create', schema: { allOf: [{ $entity: 'CoreSymbol' }, { required: ['name', 'baseAsset', 'quoteAsset', 'volumeDigits', 'priceDigits', 'isin'], properties: { scheduleId: false, priceDigits: { maximum: 5 } } }] } }],
    ['c3', 'versionEndpoint', { endpoint: 'POST /api/v1/core/symbols' }],
    ['c4', 'changeEndpoint', { endpoint: 'POST /api/v2/core/symbols', ops: [{ setRequestBody: { required: true, content: json({ $view: 'CoreSymbol/v2/create' }) } }] }],
    ['c5', 'setExample', { entity: 'CoreSymbol', record: 'eurusd', path: '/isin', value: 'EU0009652759' }],
    ['c6', 'setExample', { entity: 'CoreSymbol', record: 'btcusd', path: '/isin', value: 'XC000A2YY636' }],
  ]] },
  { id: 'UC-34', title: 'Breaking change that needs an entity fork (field rename)', migrations: [[
    ['c1', 'forkEntity', { entity: 'Lp', to: 'v2' }],
    ['c2', 'renameField', { entity: 'LpV2', from: 'enabled', to: 'active' }],
    ['c3', 'versionEndpoint', { endpoint: 'GET /api/v1/lps' }],
    ['c4', 'changeEndpoint', { endpoint: 'GET /api/v2/lps', ops: [{ changeResponse: { status: '200', response: { description: 'LPs', content: json({ type: 'array', items: { $view: 'LpV2/read' } }) } } }] }],
    ['c5', 'setExample', { entity: 'LpV2', record: 'lmax', value: { id: 3, name: 'LMAX', active: true } }],
  ]] },
  { id: 'UC-35', title: 'Rainy day: target moved, the migration replays automatically', flow: 'E-68 S03, S10, S14', migrations: [[['c1', 'addField', { entity: 'CoreSymbol', field: 'description', schema: { type: 'string' } }], ['c2', 'setExample', { entity: 'CoreSymbol', record: 'btcusd', path: '/description', value: 'Bitcoin' }]]] },
  { id: 'UC-36', title: 'Rainy day with conflicts: conflicts, resolve, conflict blocks', flow: 'E-68 TC-15', migrations: [[['c1', 'loosenField', { entity: 'CoreSymbol', field: 'name', set: { maxLength: 128 } }]]] },
  { id: 'UC-37', title: 'Rebase where another MR changed v1 after this ticket created v2', flow: 'E-68 S14', migrations: [[['c1', 'versionEndpoint', { endpoint: 'GET /api/v1/core/symbols' }], ['c2', 'changeEndpoint', { endpoint: 'GET /api/v2/core/symbols', ops: [{ setSummary: 'List core symbols (v2)' }] }]]] },
  { id: 'UC-38', title: 'Two tickets on the same entity in one merge train', flow: 'E-72', migrations: [[['c1', 'setFieldDoc', { entity: 'CoreSymbol', field: 'name', description: 'Symbol name' }]], [['c1', 'tightenField', { entity: 'CoreSymbol', field: 'baseAsset', set: { maxLength: 16 } }]]] },
  { id: 'UC-39', title: 'CI rejects missing tickets, broken links, breaking changes, invalid examples', flow: 'E-67', expectErrors: ['MI-005', 'MI-006', 'MI-007'], migrations: [[['c1', 'tightenField', { entity: 'CoreSymbol', field: 'priceDigits', set: { maximum: 3 } }]]] },
  { id: 'UC-40', title: 'Remove a deprecated endpoint that has a successor', migrations: [[['c1', 'versionEndpoint', { endpoint: 'GET /api/v1/schedules' }]], [['c1', 'removeEndpoint', { endpoint: 'GET /api/v1/schedules' }]]] },
  { id: 'UC-41', title: 'Agent runs the sunny and rainy flow unattended', flow: 'E-73 (track X); scripted here as E-72', migrations: [[['c1', 'addField', { entity: 'Schedule', field: 'region', schema: { type: 'string', maxLength: 8 } }], ['c2', 'setExample', { entity: 'Schedule', record: 'fxWeek', path: '/region', value: 'EU' }]]] },
];
