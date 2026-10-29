/** E-38 fixture: the H-entity harness tree with ten views of CoreSymbol, each used by at least one endpoint. */
import { entityTreeFiles } from '../../test/harness/entityTree.ts';
import { put, type Files } from './files.ts';

const ALL = ['id', 'name', 'symbolGroup', 'baseAsset', 'quoteAsset', 'volumeDigits', 'priceDigits', 'scheduleId', 'updatedAt'];
const excludeAllBut = (keep: string[]) => Object.fromEntries(ALL.filter((f) => !keep.includes(f)).map((f) => [f, false]));
const json = (ref: string) => ({ 'application/json': { schema: { $ref: ref } } });
const arr = (ref: string) => ({ 'application/json': { schema: { type: 'array', items: { $ref: ref } } } });
const symbolId = { name: 'symbol_id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } };

/** The six extra views (the harness has read, summary, create, update). */
export const EXTRA_VIEWS: Record<string, unknown> = {
  lookup: { allOf: [{ $ref: '../CoreSymbol.yaml' }, { required: ['id', 'name'], properties: excludeAllBut(['id', 'name', 'symbolGroup']) }] },
  option: { allOf: [{ $ref: '../CoreSymbol.yaml' }, { required: ['id', 'name'], properties: excludeAllBut(['id', 'name']) }] },
  audit: { allOf: [{ $ref: '../CoreSymbol.yaml' }, { required: ['id', 'updatedAt'], properties: excludeAllBut(['id', 'name', 'updatedAt']) }] },
  export: { allOf: [{ $ref: '../CoreSymbol.yaml' }, { required: ['name'], properties: excludeAllBut(['name', 'symbolGroup', 'baseAsset', 'quoteAsset']) }] },
  import: { allOf: [{ $ref: '../CoreSymbol.yaml' }, { required: ['name', 'baseAsset', 'quoteAsset'], properties: excludeAllBut(['name', 'symbolGroup', 'baseAsset', 'quoteAsset']) }] },
  pricing: { allOf: [{ $ref: '../CoreSymbol.yaml' }, { required: ['priceDigits'], properties: { ...excludeAllBut(['volumeDigits', 'priceDigits']), priceDigits: { maximum: 5 } } }] },
};

/** Views that should expose a new descriptive field (TC-01). */
export const EXPOSING = ['CoreSymbolRead', 'CoreSymbolCreate', 'CoreSymbolUpdate'];

export function tenViewFiles(): Files {
  let f = entityTreeFiles();
  for (const [v, value] of Object.entries(EXTRA_VIEWS)) f = put(f, `api/model/CoreSymbol/views/${v}.yaml`, value);
  const m = '../../../../../model/CoreSymbol/views/';
  const op = (dir: string, id: string, value: object) => { f = put(f, `api/paths/v1/core/symbols/${dir}/${id}.yaml`, value); };
  op('lookup', 'getApiV1CoreSymbolsLookup', { 'x-aspec-route': 'GET /api/v1/core/symbols/lookup', summary: 'Lookup', responses: { '200': { description: 'ok', content: arr(`${m}lookup.yaml`) } } });
  op('options', 'getApiV1CoreSymbolsOptions', { 'x-aspec-route': 'GET /api/v1/core/symbols/options', summary: 'Options', responses: { '200': { description: 'ok', content: arr(`${m}option.yaml`) } } });
  op('audit', 'getApiV1CoreSymbolAudit', { 'x-aspec-route': 'GET /api/v1/core/symbols/{symbol_id}/audit', summary: 'Audit', parameters: [symbolId], responses: { '200': { description: 'ok', content: json(`${m}audit.yaml`) } } });
  op('export', 'getApiV1CoreSymbolsExport', { 'x-aspec-route': 'GET /api/v1/core/symbols/export', summary: 'Export', responses: { '200': { description: 'ok', content: arr(`${m}export.yaml`) } } });
  op('import', 'postApiV1CoreSymbolsImport', { 'x-aspec-route': 'POST /api/v1/core/symbols/import', summary: 'Import', requestBody: { required: true, content: arr(`${m}import.yaml`) }, responses: { '204': { description: 'ok' } } });
  op('pricing', 'patchApiV1CoreSymbolPricing', { 'x-aspec-route': 'PATCH /api/v1/core/symbols/{symbol_id}/pricing', summary: 'Pricing', parameters: [symbolId], requestBody: { required: true, content: json(`${m}pricing.yaml`) }, responses: { '200': { description: 'ok', content: json(`${m}pricing.yaml`) } } });
  return f;
}

export const VIEW_FILES = ['read', 'summary', 'create', 'update', ...Object.keys(EXTRA_VIEWS)].map((v) => `api/model/CoreSymbol/views/${v}.yaml`);
export const ENTITY_FILE = 'api/model/CoreSymbol/CoreSymbol.yaml';
export const ALL_FIELDS = ALL;
