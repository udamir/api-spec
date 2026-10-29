/**
 * Realignment scenarios (Migrations design §7.2 table): `main` applies one migration after the branch's base; the
 * branch's migration is replayed on the new baseline. Each scenario names the case it exercises and what the result
 * must contain (no lost change, no silent decision).
 */
import type { TreeState } from '../../src/change/state.ts';
import { stateValue, endpointFor, entitiesOf } from '../../src/migrate/model.ts';

type C = [string, string, Record<string, unknown>];

export interface Scenario {
  id: string;
  title: string;
  main: C[][];
  branch: C[];
  /** expected outcome: clean (no conflict) or the conflict kind */
  expect: 'clean' | 'K1' | 'K2' | 'K3' | 'K4' | 'K5';
  /** cases that must be reported */
  cases?: string[];
  /** assertions on the replayed result (clean scenarios) */
  check?: (s: TreeState) => boolean;
}

const field = (s: TreeState, e: string, f: string) => { const x = entitiesOf(s).get(e); return x ? stateValue(s, x.file, `properties/${f}`) as Record<string, unknown> | undefined : undefined; };
const view = (s: TreeState, file: string) => stateValue(s, file, 'allOf[i:1]') as Record<string, unknown> | undefined;
const op = (s: TreeState, route: string) => { const e = endpointFor(s, route); return e ? s.files.get(e.file)!.value as Record<string, unknown> : undefined; };
const params = (s: TreeState, route: string) => ((op(s, route)?.parameters ?? []) as { name: string; in: string; schema?: Record<string, unknown>; description?: string }[]);

export const SCENARIOS: Scenario[] = [
  { id: 'S01', title: 'R1 different entities', expect: 'clean', cases: ['R1'],
    main: [[['c1', 'tightenField', { entity: 'Lp', field: 'name', set: { maxLength: 32 } }]]],
    branch: [['c1', 'addField', { entity: 'CoreSymbol', field: 'description', schema: { type: 'string' } }]],
    check: (s) => field(s, 'CoreSymbol', 'description')?.type === 'string' && field(s, 'Lp', 'name')?.maxLength === 32 },
  { id: 'S02', title: 'R1 shared enum and entity doc', expect: 'clean', cases: ['R1'],
    main: [[['c1', 'addEnumValue', { enum: 'SymbolGroupKind', value: 'indices' }]]],
    branch: [['c1', 'setFieldDoc', { entity: 'CoreSymbol', field: 'baseAsset', description: 'Base asset code' }]],
    check: (s) => field(s, 'CoreSymbol', 'baseAsset')?.description === 'Base asset code' },
  { id: 'S03', title: 'R2 entity renamed on main', expect: 'clean', cases: ['R2'],
    main: [[['c1', 'renameEntity', { from: 'CoreSymbol', to: 'Symbol' }]]],
    branch: [['c1', 'addField', { entity: 'CoreSymbol', field: 'description', schema: { type: 'string' } }]],
    check: (s) => field(s, 'Symbol', 'description')?.type === 'string' && !entitiesOf(s).has('CoreSymbol') },
  { id: 'S04', title: 'R2 field renamed on main', expect: 'clean', cases: ['R2'],
    main: [[['c1', 'renameField', { entity: 'CoreSymbol', from: 'baseAsset', to: 'base' }]]],
    branch: [['c1', 'tightenField', { entity: 'CoreSymbol', field: 'baseAsset', set: { maxLength: 16 } }]],
    check: (s) => field(s, 'CoreSymbol', 'base')?.maxLength === 16 && field(s, 'CoreSymbol', 'baseAsset') === undefined },
  { id: 'S05', title: 'R2 endpoint moved on main', expect: 'clean', cases: ['R2'],
    main: [[['c1', 'moveEndpoint', { endpoint: 'GET /api/v1/schedules', to: 'GET /api/v1/trading/schedules' }]]],
    branch: [['c1', 'changeEndpoint', { endpoint: 'GET /api/v1/schedules', ops: [{ setSummary: 'All trading schedules' }] }]],
    check: (s) => op(s, 'GET /api/v1/trading/schedules')?.summary === 'All trading schedules' && !op(s, 'GET /api/v1/schedules') },
  { id: 'S06', title: 'R2 view of a renamed entity', expect: 'clean', cases: ['R2'],
    main: [[['c1', 'renameEntity', { from: 'Lp', to: 'LiquidityProvider' }]]],
    branch: [['c1', 'requireField', { view: 'Lp/create', field: 'enabled' }]],
    check: (s) => ((view(s, 'model/LiquidityProvider/views/create.yaml')?.required ?? []) as string[]).includes('enabled') },
  { id: 'S07', title: 'R3 same field added on both sides', expect: 'clean', cases: ['R3'],
    main: [[['c1', 'addField', { entity: 'CoreSymbol', field: 'description', schema: { type: 'string', maxLength: 512 } }]]],
    branch: [['c1', 'addField', { entity: 'CoreSymbol', field: 'description', schema: { type: 'string', maxLength: 512 } }]],
    check: (s) => field(s, 'CoreSymbol', 'description')?.maxLength === 512 },
  { id: 'S08', title: 'R3 same constraint on both sides', expect: 'clean', cases: ['R3'],
    main: [[['c1', 'tightenField', { entity: 'Lp', field: 'name', set: { maxLength: 32 } }]]],
    branch: [['c1', 'tightenField', { entity: 'Lp', field: 'name', set: { maxLength: 32 } }], ['c2', 'setFieldDoc', { entity: 'Lp', field: 'enabled', description: 'Active' }]],
    check: (s) => field(s, 'Lp', 'name')?.maxLength === 32 && field(s, 'Lp', 'enabled')?.description === 'Active' },
  { id: 'S09', title: 'R3 same documentation on both sides plus another change', expect: 'clean', cases: ['R3'],
    main: [[['c1', 'setFieldDoc', { entity: 'Schedule', field: 'timezone', description: 'IANA zone' }]]],
    branch: [['c1', 'setFieldDoc', { entity: 'Schedule', field: 'timezone', description: 'IANA zone' }], ['c2', 'tightenField', { entity: 'Schedule', field: 'timezone', set: { maxLength: 40 } }]],
    check: (s) => field(s, 'Schedule', 'timezone')?.maxLength === 40 && field(s, 'Schedule', 'timezone')?.description === 'IANA zone' },
  { id: 'S10', title: 'R4 full field replace merged with a keyword change on main', expect: 'clean', cases: ['R4'],
    main: [[['c1', 'tightenField', { entity: 'CoreSymbol', field: 'name', set: { maxLength: 32 } }]]],
    branch: [['c1', 'changeField', { entity: 'CoreSymbol', field: 'name', schema: { type: 'string', minLength: 1, maxLength: 64, description: 'Display name, unique per tenant' } }]],
    check: (s) => field(s, 'CoreSymbol', 'name')?.maxLength === 32 && field(s, 'CoreSymbol', 'name')?.description === 'Display name, unique per tenant' },
  { id: 'S11', title: 'R4 different enum values', expect: 'clean', cases: ['R4'],
    main: [[['c1', 'addEnumValue', { enum: 'SymbolGroupKind', value: 'indices' }]]],
    branch: [['c1', 'addEnumValue', { enum: 'SymbolGroupKind', value: 'energy' }]],
    check: (s) => { const v = (s.files.get('shared/enums/SymbolGroupKind.yaml')!.value as { enum: string[] }).enum; return v.includes('indices') && v.includes('energy'); } },
  { id: 'S12', title: 'R4 different parameters of one endpoint', expect: 'clean', cases: ['R4'],
    main: [[['c1', 'changeEndpoint', { endpoint: 'GET /api/v1/core/symbols', ops: [{ addParameter: { name: 'group', in: 'query', schema: { type: 'string' } } }] }]]],
    branch: [['c1', 'changeEndpoint', { endpoint: 'GET /api/v1/core/symbols', ops: [{ addParameter: { name: 'page', in: 'query', schema: { type: 'integer' } } }] }]],
    check: (s) => ['group', 'page'].every((n) => params(s, 'GET /api/v1/core/symbols').some((p) => p.name === n)) },
  { id: 'S13', title: 'R4 one view, different properties', expect: 'clean', cases: ['R4'],
    main: [[['c1', 'requireField', { view: 'CoreSymbol/read', field: 'updatedAt' }]]],
    branch: [['c1', 'tightenInView', { view: 'CoreSymbol/read', field: 'priceDigits', set: { maximum: 10 } }]],
    check: (s) => { const o = view(s, 'model/CoreSymbol/views/read.yaml')!; return (o.required as string[]).includes('updatedAt') && (o.properties as Record<string, { maximum?: number }>).priceDigits!.maximum === 10; } },
  { id: 'S14', title: 'R5 versionEndpoint after a non-breaking change of v1', expect: 'clean', cases: ['R5'],
    main: [[['c1', 'changeEndpoint', { endpoint: 'GET /api/v1/core/symbols', ops: [{ addParameter: { name: 'group', in: 'query', schema: { type: 'string' } } }] }]]],
    branch: [['c1', 'versionEndpoint', { endpoint: 'GET /api/v1/core/symbols' }], ['c2', 'changeEndpoint', { endpoint: 'GET /api/v2/core/symbols', ops: [{ changeParameter: { in: 'query', name: 'limit', set: { schema: { maximum: 100 } } } }] }]],
    check: (s) => params(s, 'GET /api/v2/core/symbols').some((p) => p.name === 'group') && params(s, 'GET /api/v2/core/symbols').find((p) => p.name === 'limit')!.schema!.maximum === 100 && op(s, 'GET /api/v1/core/symbols')!.deprecated === true },
  { id: 'S15', title: 'R5 v1 summary changed on main, v2 response changed on the branch', expect: 'clean', cases: ['R5'],
    main: [[['c1', 'changeEndpoint', { endpoint: 'GET /api/v1/core/symbols/{symbol_id}', ops: [{ setSummary: 'Get one core symbol' }] }]]],
    branch: [['c1', 'versionEndpoint', { endpoint: 'GET /api/v1/core/symbols/{symbol_id}' }], ['c2', 'changeEndpoint', { endpoint: 'GET /api/v2/core/symbols/{symbol_id}', ops: [{ setResponseDoc: { status: '404', description: 'No such symbol' } }] }]],
    check: (s) => op(s, 'GET /api/v2/core/symbols/{symbol_id}')!.summary === 'Get one core symbol' && (op(s, 'GET /api/v2/core/symbols/{symbol_id}')!.responses as Record<string, { description: string }>)['404']!.description === 'No such symbol' },
  { id: 'S16', title: 'R6 positional server index after main prepended a server', expect: 'clean', cases: ['R6'],
    main: [[['c1', 'setServers', { servers: [{ url: 'https://eu.cp.example.com' }, { url: 'https://cp.example.com' }] }]]],
    branch: [['c1', 'jsonPatch', { file: 'openapi.yaml', ops: [{ op: 'add', path: '/servers/0/description', value: 'Production' }] }]],
    check: (s) => ((s.files.get('openapi.yaml')!.value as { servers: { url: string; description?: string }[] }).servers.find((x) => x.url === 'https://cp.example.com')!.description === 'Production') },
  { id: 'S17', title: 'R6 positional parameter index after main added a parameter', expect: 'clean', cases: ['R6'],
    main: [[['c1', 'changeEndpoint', { endpoint: 'GET /api/v1/core/symbols', ops: [{ addParameter: { name: 'after', in: 'query', schema: { type: 'string' } } }] }]]],
    branch: [['c1', 'jsonPatch', { file: 'paths/v1/core/symbols/getApiV1CoreSymbols.yaml', ops: [{ op: 'test', path: '/parameters/0/schema/maximum', value: 1000 }, { op: 'replace', path: '/parameters/0/schema/maximum', value: 100 }] }]],
    check: (s) => params(s, 'GET /api/v1/core/symbols').find((p) => p.name === 'limit')!.schema!.maximum === 100 },
  { id: 'S18', title: 'K1 same constraint to different values', expect: 'K1',
    main: [[['c1', 'tightenField', { entity: 'CoreSymbol', field: 'name', set: { maxLength: 32 } }]]],
    branch: [['c1', 'loosenField', { entity: 'CoreSymbol', field: 'name', set: { maxLength: 128 } }]] },
  { id: 'S19', title: 'K1 same description', expect: 'K1',
    main: [[['c1', 'setFieldDoc', { entity: 'Lp', field: 'name', description: 'Name A' }]]],
    branch: [['c1', 'setFieldDoc', { entity: 'Lp', field: 'name', description: 'Name B' }]] },
  { id: 'S20', title: 'K1 summary by semantic op on main, JSON Patch on the branch', expect: 'K1',
    main: [[['c1', 'changeEndpoint', { endpoint: 'GET /api/v1/schedules', ops: [{ setSummary: 'A' }] }]]],
    branch: [['c1', 'jsonPatch', { file: 'paths/v1/schedules/getApiV1Schedules.yaml', ops: [{ op: 'replace', path: '/summary', value: 'B' }] }]] },
  { id: 'S21', title: 'K1 both create the same view differently (X1)', expect: 'K1',
    main: [[['c1', 'createView', { view: 'CoreSymbol/detail', required: ['id'] }]]],
    branch: [['c1', 'createView', { view: 'CoreSymbol/detail', required: ['id', 'name'] }]] },
  { id: 'S22', title: 'K2 view deleted on main, changed on the branch', expect: 'K2',
    main: [[['c1', 'deleteView', { view: 'Schedule/read' }]]],
    branch: [['c1', 'tightenInView', { view: 'Schedule/read', field: 'name', set: { maxLength: 10 } }]] },
  { id: 'S23', title: 'K2 field removed on main, changed on the branch', expect: 'K2',
    main: [[['c1', 'removeField', { entity: 'LpSymbol', field: 'markup', force: true }]]],
    branch: [['c1', 'tightenField', { entity: 'LpSymbol', field: 'markup', set: { maximum: 10 } }]] },
  { id: 'S24', title: 'K2 view changed on main, deleted on the branch', expect: 'K2',
    main: [[['c1', 'tightenInView', { view: 'Schedule/read', field: 'name', set: { maxLength: 10 } }]]],
    branch: [['c1', 'deleteView', { view: 'Schedule/read' }]] },
  { id: 'S25', title: 'K3 versionEndpoint to a v2 that now exists', expect: 'K3',
    main: [[['c1', 'versionEndpoint', { endpoint: 'GET /api/v1/schedules' }]]],
    branch: [['c1', 'versionEndpoint', { endpoint: 'GET /api/v1/schedules' }], ['c2', 'changeEndpoint', { endpoint: 'GET /api/v2/schedules', ops: [{ setSummary: 'Schedules v2' }] }]] },
  { id: 'S26', title: 'K4 new endpoint references a view deleted on main', expect: 'K4',
    main: [[['c1', 'deleteView', { view: 'Schedule/read' }]]],
    branch: [['c1', 'createEndpoint', { route: 'GET /api/v1/schedules/{schedule_id}', operationId: 'getApiV1Schedule', operation: { summary: 'Get a schedule', parameters: [{ name: 'schedule_id', in: 'path', required: true, schema: { type: 'integer' } }], responses: { '200': { description: 'Schedule', content: { 'application/json': { schema: { $ref: '../../../model/Schedule/views/read.yaml' } } } } } } }]] },
  { id: 'S27', title: 'K4 response switched to a view deleted on main', expect: 'K4',
    main: [[['c1', 'deleteView', { view: 'Schedule/read' }]]],
    branch: [['c1', 'changeEndpoint', { endpoint: 'GET /api/v1/schedules', ops: [{ changeResponse: { status: '200', response: { description: 'Schedules', content: { 'application/json': { schema: { type: 'array', items: { $ref: '../../../model/Schedule/views/read.yaml' } } } } } } }] }]] },
  { id: 'S28', title: 'K5 change breaking for an endpoint added on main', expect: 'K5',
    main: [[['c1', 'createEndpoint', { route: 'GET /api/v1/schedules/{schedule_id}', operationId: 'getApiV1Schedule', operation: { summary: 'Get a schedule', parameters: [{ name: 'schedule_id', in: 'path', required: true, schema: { type: 'integer' } }], responses: { '200': { description: 'Schedule', content: { 'application/json': { schema: { $view: 'Schedule/read' } } } } } } }]]],
    branch: [['c1', 'unrequireField', { view: 'Schedule/read', field: 'timezone' }], ['c2', 'excludeField', { view: 'Schedule/read', field: 'timezone' }]] },
  { id: 'S29', title: 'R1 several main migrations elsewhere', expect: 'clean', cases: ['R1'],
    main: [[['c1', 'addEnumValue', { enum: 'SymbolGroupKind', value: 'indices' }]], [['c1', 'tightenField', { entity: 'Lp', field: 'name', set: { maxLength: 40 } }]], [['c1', 'setInfo', { info: { description: 'Control plane' } }]]],
    branch: [['c1', 'addField', { entity: 'Schedule', field: 'region', schema: { type: 'string' } }], ['c2', 'setExample', { entity: 'Schedule', record: 'fxWeek', path: '/region', value: 'EU' }]],
    check: (s) => field(s, 'Schedule', 'region')?.type === 'string' },
  { id: 'S30', title: 'R2 + R4 entity renamed and changed on main', expect: 'clean', cases: ['R2'],
    main: [[['c1', 'renameEntity', { from: 'CoreSymbol', to: 'Symbol' }], ['c2', 'tightenField', { entity: 'Symbol', field: 'name', set: { maxLength: 48 } }]]],
    branch: [['c1', 'addField', { entity: 'CoreSymbol', field: 'description', schema: { type: 'string' } }], ['c2', 'setExample', { entity: 'CoreSymbol', record: 'eurusd', path: '/description', value: 'Euro' }]],
    check: (s) => field(s, 'Symbol', 'name')?.maxLength === 48 && field(s, 'Symbol', 'description')?.type === 'string' && ((s.files.get('model/Symbol/examples.yaml')!.value as Record<string, Record<string, unknown>>).eurusd!.description === 'Euro') },
];
