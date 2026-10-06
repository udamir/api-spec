import { describe, it, expect } from 'vitest';
import { getAt, isPlainObject, parsePointer } from '../../src/util/canon.ts';
import { compileSchema } from '../../src/util/ajv.ts';
import { buildModel } from '../../src/compare/model.ts';
import { bundleTree } from '../../src/bundle/bundle.ts';
import { buildLinkGraph } from '../../src/layout/linkGraph.ts';
import { entityIndex } from '../../src/entity/model.ts';
import { normalizedTreeDoc } from '../../src/entity/semantics/bundle.ts';
import { normalizeSchema } from '../../src/entity/semantics/normalize.ts';
import { checkListParameters } from '../../src/entity/semantics/params.ts';
import { classifyEntityChange, summary } from '../../src/entity/classify.ts';
import { entityTreeFiles } from '../../test/harness/entityTree.ts';
import { edit, put, treeOf, type Files } from '../E-38/files.ts';
import { cbridgeCopyFiles, cbridgeInference } from '../E-32/cbridge.ts';
import { measure, note } from '../lib.ts';

const E = 'E-37';
type Obj = Record<string, any>;
const json = (schema: unknown) => ({ 'application/json': { schema } });
const ndoc = async (f: Files, o: Parameters<typeof normalizedTreeDoc>[1] = { exclusions: 'drop', positions: 'drop', stripMarkers: true }) => (await normalizedTreeDoc(await treeOf(f), o)).doc as Obj;
const bodyOf = (doc: Obj, path: string, method: string, where: string) => getAt(doc, parsePointer(`/paths/${path.replace(/~/g, '~0').replace(/\//g, '~1')}/${method}${where}`)) as Obj;
/** Track N's product bundle (views normalized by default) must not block on the pattern. */
async function productBundle(f: Files) {
  const t = await treeOf(f);
  const out = [];
  for (const allof of ['merge', 'keep'] as const) {
    const r = await bundleTree(t, { allof });
    out.push({ allof, blocked: r.blocked, errors: r.findings.filter((x) => x.level === 'E').map((x) => `${x.rule} ${x.message.text}`).slice(0, 3), doc: r.doc as Obj | undefined });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// fixtures on top of the harness entity tree (paths layout, root api/, pathsDir paths, prefix /api stripped)

function polymorphic(): Files {
  let f = entityTreeFiles();
  f = put(f, 'api/model/ReportingServer/ReportingServer.yaml', {
    'x-aspec-entity': { name: 'ReportingServer' }, type: 'object',
    properties: {
      id: { type: 'integer', minimum: 1, readOnly: true }, name: { type: 'string', maxLength: 64 }, type: { type: 'string', enum: ['mt5', 'ctrader'] },
      host: { type: 'string' }, login: { type: 'integer' }, token: { type: 'string', writeOnly: true }, environment: { type: 'string', enum: ['live', 'demo'] },
    },
  });
  f = put(f, 'api/model/ReportingServer/views/mt5.yaml', { allOf: [{ $ref: '../ReportingServer.yaml' }, { required: ['type', 'name', 'host', 'login'], properties: { type: { const: 'mt5' }, token: false, environment: false } }] });
  f = put(f, 'api/model/ReportingServer/views/ctrader.yaml', { allOf: [{ $ref: '../ReportingServer.yaml' }, { required: ['type', 'name', 'token', 'environment'], properties: { type: { const: 'ctrader' }, host: false, login: false } }] });
  const v = '../../../../model/ReportingServer/views/';
  const union = { oneOf: [{ $ref: `${v}mt5.yaml` }, { $ref: `${v}ctrader.yaml` }], discriminator: { propertyName: 'type', mapping: { mt5: `${v}mt5.yaml`, ctrader: `${v}ctrader.yaml` } } };
  f = put(f, 'api/paths/v1/reporting/servers/getApiV1ReportingServers.yaml', { 'x-aspec-route': 'GET /api/v1/reporting/servers', summary: 'List', responses: { '200': { description: 'ok', content: json({ type: 'array', items: union }) } } });
  f = put(f, 'api/paths/v1/reporting/servers/postApiV1ReportingServers.yaml', { 'x-aspec-route': 'POST /api/v1/reporting/servers', summary: 'Create', requestBody: { required: true, content: json(structuredClone(union)) }, responses: { '201': { description: 'ok', content: json(structuredClone(union)) } } });
  // TC-02: a summary over the union that excludes `host`, a field only the mt5 subtype has
  f = put(f, 'api/paths/v1/reporting/servers/summary/getApiV1ReportingServersSummary.yaml', { 'x-aspec-route': 'GET /api/v1/reporting/servers/summary', summary: 'Summary', responses: { '200': { description: 'ok', content: json({ type: 'array', items: { allOf: [{ oneOf: [{ $ref: `../${v}mt5.yaml` }, { $ref: `../${v}ctrader.yaml` }] }, { properties: { host: false, login: false } }] } }) } } });
  return f;
}

function inheritance(): Files {
  let f = entityTreeFiles();
  f = put(f, 'api/model/Party/Party.yaml', { 'x-aspec-entity': { name: 'Party' }, type: 'object', properties: { id: { type: 'integer', readOnly: true }, name: { type: 'string', maxLength: 64 } } });
  f = put(f, 'api/model/Customer/Customer.yaml', { 'x-aspec-entity': { name: 'Customer' }, allOf: [{ $ref: '../Party/Party.yaml' }, { type: 'object', properties: { creditLimit: { type: 'number', minimum: 0 } } }] });
  f = put(f, 'api/model/Customer/views/read.yaml', { allOf: [{ $ref: '../Customer.yaml' }, { required: ['id', 'name'], properties: { creditLimit: { maximum: 1000 } } }] });
  f = put(f, 'api/paths/v1/customers/getApiV1Customers.yaml', { 'x-aspec-route': 'GET /api/v1/customers', summary: 'List', responses: { '200': { description: 'ok', content: json({ type: 'array', items: { $ref: '../../../model/Customer/views/read.yaml' } }) } } });
  return f;
}

function recursive(): Files {
  let f = entityTreeFiles();
  f = put(f, 'api/model/RuleNode/RuleNode.yaml', { 'x-aspec-entity': { name: 'RuleNode' }, type: 'object', properties: { id: { type: 'integer', readOnly: true }, name: { type: 'string' }, parentId: { type: 'integer', 'x-aspec-relation': 'RuleNode' } } });
  f = put(f, 'api/model/RuleNode/views/tree.yaml', { allOf: [{ $ref: '../RuleNode.yaml' }, { required: ['id', 'name'], properties: { parentId: false, children: { type: 'array', items: { $ref: './tree.yaml' } } } }] });
  f = put(f, 'api/paths/v1/rules/tree/getApiV1RulesTree.yaml', { 'x-aspec-route': 'GET /api/v1/rules/tree', summary: 'Tree', responses: { '200': { description: 'ok', content: json({ $ref: '../../../../model/RuleNode/views/tree.yaml' }) } } });
  return f;
}

function maps(): Files {
  let f = entityTreeFiles();
  f = put(f, 'api/model/Stream/Stream.yaml', { 'x-aspec-entity': { name: 'Stream' }, type: 'object', properties: { id: { type: 'integer', readOnly: true }, labels: { type: 'object', additionalProperties: { type: 'string', maxLength: 64 } }, metadata: { type: 'object' } } });
  f = put(f, 'api/model/Stream/views/create.yaml', { allOf: [{ $ref: '../Stream.yaml' }, { properties: { labels: { maxProperties: 10, additionalProperties: { maxLength: 16 } }, metadata: false } }] });
  f = put(f, 'api/paths/v1/streams/postApiV1Streams.yaml', { 'x-aspec-route': 'POST /api/v1/streams', summary: 'Create', requestBody: { content: json({ $ref: '../../../model/Stream/views/create.yaml' }) }, responses: { '204': { description: 'ok' } } });
  return f;
}

describe('E-37 polymorphism, nesting and non-entity payloads', () => {
  it('TC-E37-01 polymorphic entity: one entity with subtype views; discriminator mapping correct after normalization', async () => {
    const f = polymorphic();
    expect((await treeOf(f)).findings).toEqual([]);
    const doc = await ndoc(f);
    const items = bodyOf(doc, '/api/v1/reporting/servers', 'get', '/responses/200/content/application~1json/schema/items');
    expect(items.oneOf).toHaveLength(2);
    const [mt5, ct] = items.oneOf as Obj[];
    expect(Object.keys(mt5!.properties).sort()).toEqual(['host', 'id', 'login', 'name', 'type']);
    expect(Object.keys(ct!.properties).sort()).toEqual(['environment', 'id', 'name', 'type']); // token writeOnly: dropped in the response
    expect(items.discriminator.propertyName).toBe('type');
    expect(Object.keys(items.discriminator.mapping).sort()).toEqual(['ctrader', 'mt5']);
    const req = bodyOf(doc, '/api/v1/reporting/servers', 'post', '/requestBody/content/application~1json/schema');
    expect(Object.keys((req.oneOf as Obj[])[1]!.properties).sort()).toEqual(['environment', 'name', 'token', 'type']); // id readOnly: dropped in the request
    // the effective model records the discriminator fact and Ajv selects exactly one branch
    const facts = buildModel(doc).discriminators;
    expect(facts.some((d) => d.propertyName === 'type' && Object.keys(d.values).sort().join() === 'ctrader,mt5')).toBe(true);
    const v = compileSchema(items);
    expect(v({ id: 1, type: 'mt5', name: 'a', host: 'h', login: 1 })).toBe(true);
    expect(v({ id: 1, type: 'ctrader', name: 'a', environment: 'live' })).toBe(true);
    expect(v({ id: 1, type: 'ctrader', name: 'a' })).toBe(false);
    const pb = await productBundle(f);
    measure(E, 'TC-01 product bundle (track N)', pb.map((x) => ({ allof: x.allof, blocked: x.blocked, errors: x.errors })));
    note(E, `TC-01 pattern: a polymorphic resource is ONE entity holding the union of the subtype fields (widest; the discriminator field an enum), one view per subtype (\`const\` on the discriminator, \`false\` for the other subtypes' fields, its own required list), and the union (oneOf + discriminator.mapping to the subtype view files) written where it is used (operation body, or a \`_schemas/\` file when shared). Normalization keeps oneOf and the mapping; position filtering applies per branch. Track N's product bundle on this tree: ${pb.map((x) => `${x.allof}: ${x.blocked ? 'blocked ' + x.errors.join('; ') : 'ok'}`).join(', ')}.`);
  });

  it('TC-E37-02 a view of the polymorphic entity excluding a field present in one subtype only', async () => {
    const f = polymorphic();
    const doc = await ndoc(f);
    const items = bodyOf(doc, '/api/v1/reporting/servers/summary', 'get', '/responses/200/content/application~1json/schema/items');
    // the exclusion member is distributed into every branch (allOf[oneOf[A,B],C] = oneOf[A∩C, B∩C])
    expect(items.oneOf).toHaveLength(2);
    expect(Object.keys((items.oneOf as Obj[])[0]!.properties).sort()).toEqual(['id', 'name', 'type']);
    // raw tree and validator-faithful normalization agree on instances
    const forbid = (await ndoc(f, { exclusions: 'forbid', positions: 'off' }));
    const nItems = bodyOf(forbid, '/api/v1/reporting/servers/summary', 'get', '/responses/200/content/application~1json/schema/items');
    const t = await treeOf(f);
    const bundled = (await bundleTree(t, { allof: 'keep', skipCheck: true, views: 'off' })).doc as Obj;
    const rawItems = bodyOf(bundled, '/api/v1/reporting/servers/summary', 'get', '/responses/200/content/application~1json/schema/items');
    const raw = compileSchema({ ...rawItems, components: bundled.components });
    const norm = compileSchema(nItems);
    const xs = [{ type: 'mt5', name: 'a', host: 'h' }, { type: 'mt5', name: 'a' }, { type: 'ctrader', name: 'a', token: 't', environment: 'demo' }, { type: 'ctrader', name: 'a', host: 'h', token: 't', environment: 'demo' }, { type: 'x', name: 'a' }];
    const rawR = xs.map((x) => raw(x)), normR = xs.map((x) => norm(x));
    expect(normR).toEqual(rawR);
    measure(E, 'TC-02 instances', { raw: rawR, normalized: normR });
    note(E, 'TC-02: `false` exclusions over a polymorphic union work: the normalizer distributes the exclusion member into every oneOf/anyOf branch (exact: allOf[oneOf[A,B],C] = oneOf[A∩C, B∩C]); raw and normalized agree on every tested instance. Without distribution a top-level `host: false` would be dropped while the mt5 branch still defines host, so the bundle must distribute (track N: same rule needed in src/entity/normalize.ts).');
  });

  it('TC-E37-03 allOf inheritance between entities: views normalize; generator output and the index', async () => {
    const f = inheritance();
    const t = await treeOf(f);
    expect(t.findings).toEqual([]);
    const idx = entityIndex(t);
    const fields = Object.keys(idx.entities.get('Customer')!.fields);
    const doc = await ndoc(f);
    const items = bodyOf(doc, '/api/v1/customers', 'get', '/responses/200/content/application~1json/schema/items');
    expect(Object.keys(items.properties).sort()).toEqual(['creditLimit', 'id', 'name']);
    expect(items.properties.creditLimit).toEqual({ type: 'number', minimum: 0, maximum: 1000 });
    const pb = await productBundle(f);
    const keep = pb.find((x) => x.allof === 'keep')!.doc;
    const customer = keep ? (keep.components?.schemas?.Customer as Obj | undefined) : undefined;
    measure(E, 'TC-03', { indexFieldsOfDerived: fields, generatorKeepsInheritance: !!customer && Array.isArray(customer.allOf), product: pb.map((x) => ({ allof: x.allof, blocked: x.blocked, errors: x.errors })) });
    expect(fields).toEqual([]); // foundation limitation: entityIndex reads only top-level properties
    note(E, `TC-03: entity-to-entity inheritance (\`Customer: allOf [Party, {...}]\`) normalizes correctly in views (all inherited fields, tightenings applied), but it breaks the entity rules: the derived entity references another entity (ME-008) and \`entityIndex\` sees no fields (it reads top-level properties only), so field-level tooling (propagation, ME-007, inference) is blind to inherited fields. Pattern: inheritance is a generator concern, not a model one. Flat entities share fields through fragments (\`fields/Party.yaml\` included by both entities' allOf, EMD §3.3 field groups) or through a polymorphic entity (TC-01); the generator output keeps \`allOf\` only for real non-entity inheritance. Track N's generator output ${customer ? (Array.isArray(customer.allOf) ? 'keeps' : 'flattens') + ' the Customer allOf' : 'has no Customer component'} on this tree.`);
  });

  it('TC-E37-04 recursive entity: relation by id plus a recursive view; bundle terminates; names stable', async () => {
    const f = recursive();
    const t = await treeOf(f);
    expect(t.findings).toEqual([]);
    const a = await ndoc(f), b = await ndoc(f);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    const m = buildModel(a);
    expect(m.stats.cyclicSchemas).toBeGreaterThan(0);
    const tree = bodyOf(a, '/api/v1/rules/tree', 'get', '/responses/200/content/application~1json/schema');
    expect(Object.keys(tree.properties).sort()).toEqual(['children', 'id', 'name']);
    expect(tree.properties.children.items.$ref).toMatch(/^#\/components\/schemas\//);
    const v = compileSchema({ ...tree, components: a.components });
    expect(v({ id: 1, name: 'root', children: [{ id: 2, name: 'leaf', children: [] }] })).toBe(true);
    const pb1 = await productBundle(f), pb2 = await productBundle(f);
    const names = (x: typeof pb1) => x.map((y) => Object.keys(y.doc?.components?.schemas ?? {}).sort().join(','));
    expect(names(pb2)).toEqual(names(pb1));
    measure(E, 'TC-04', { components: names(pb1), product: pb1.map((x) => ({ allof: x.allof, blocked: x.blocked, errors: x.errors })) });
    note(E, 'TC-04 pattern: a recursive resource holds the relation as an id (`parentId`, x-aspec-relation to itself) and a recursive view embeds itself (`children: {items: {$ref: ./tree.yaml}}`); normalization keeps the cycle as a component reference, the effective model canonicalizes it (cyclic schema), Ajv validates nested instances, and two bundles give the same component names.');
  });

  it('TC-E37-05 map fields and free-form objects', async () => {
    const f = maps();
    expect((await treeOf(f)).findings).toEqual([]);
    const doc = await ndoc(f);
    const s = bodyOf(doc, '/api/v1/streams', 'post', '/requestBody/content/application~1json/schema');
    expect(Object.keys(s.properties).sort()).toEqual(['labels']); // id readOnly (request), metadata excluded
    expect(s.properties.labels).toEqual({ type: 'object', additionalProperties: { type: 'string', maxLength: 16 }, maxProperties: 10 });
    const entity = { type: 'object', properties: { labels: { type: 'object', additionalProperties: { type: 'string', maxLength: 64 } }, metadata: { type: 'object' } } };
    const over = { properties: { labels: { maxProperties: 10, additionalProperties: { maxLength: 16 } }, metadata: false } };
    const raw = compileSchema({ $defs: { E: entity }, allOf: [{ $ref: '#/$defs/E' }, over] });
    const norm = compileSchema(normalizeSchema({ allOf: [{ $ref: '#/$defs/E' }, over] }, 'response', { resolve: () => entity, exclusions: 'forbid' }) as object);
    const xs = [{ labels: { a: 'x' } }, { labels: { a: 'x'.repeat(17) } }, { labels: Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`k${i}`, 'v'])) }, { metadata: {} }, { labels: { a: 1 } }];
    expect(xs.map((x) => norm(x))).toEqual(xs.map((x) => raw(x)));
    note(E, 'TC-05: map fields (`additionalProperties: {schema}`) are ordinary entity fields; views tighten the map (maxProperties) and its values (additionalProperties keywords intersect recursively); free-form objects (`type: object` without properties) are fields too and can be excluded. Raw and normalized agree. Rule: the inference never extracts a map value or a free-form object as an entity (no properties).');
  });

  it('TC-E37-06 list envelope stays in _schemas/, references a view, envelope copies linked (IS-012)', async () => {
    let f = entityTreeFiles();
    const env = f['api/paths/v1/core/symbols/_schemas/CoreSymbolList.yaml']!;
    // a second list endpoint with a copy of the envelope, linked both ways
    f = { ...f, 'api/paths/v1/core/symbols/_schemas/CoreSymbolList.yaml': `# aspec:copy ../search/_schemas/CoreSymbolSearchList.yaml\n${env}` };
    f = { ...f, 'api/paths/v1/core/symbols/search/_schemas/CoreSymbolSearchList.yaml': `# aspec:copy-of ../../_schemas/CoreSymbolList.yaml\n${env.replace(/\.\.\/\.\.\/\.\.\/\.\.\/\.\.\/model/g, '../../../../../../model')}` };
    f = put(f, 'api/paths/v1/core/symbols/search/getApiV1CoreSymbolsSearch.yaml', { 'x-aspec-route': 'GET /api/v1/core/symbols/search', summary: 'Search', responses: { '200': { description: 'ok', content: json({ $ref: './_schemas/CoreSymbolSearchList.yaml' }) } } });
    const t = await treeOf(f);
    expect(t.findings).toEqual([]);
    const lg = buildLinkGraph(t);
    expect(lg.problems).toEqual([]);
    expect([...lg.groups.values()].some((g) => [g.origin, ...g.members].some((m) => m.endsWith('CoreSymbolSearchList.yaml')) && [g.origin, ...g.members].some((m) => m.endsWith('/CoreSymbolList.yaml')))).toBe(true);
    const doc = await ndoc(f);
    const a = bodyOf(doc, '/api/v1/core/symbols', 'get', '/responses/200/content/application~1json/schema');
    const b = bodyOf(doc, '/api/v1/core/symbols/search', 'get', '/responses/200/content/application~1json/schema');
    expect(b).toEqual(a);
    expect(Object.keys(a.properties.symbols.items.properties).sort()).toEqual(['id', 'name']);
  });

  it('TC-E37-07 validation and import results, CSV exports and multipart uploads are classified', async () => {
    const r = await cbridgeInference();
    const copy = await cbridgeCopyFiles();
    const nonJson = r.discovery.bodies.filter((b) => b.skipped === 'non-json');
    const byMedia: Record<string, number> = {};
    for (const b of nonJson) byMedia[b.mediaType] = (byMedia[b.mediaType] ?? 0) + 1;
    // non-JSON bodies are left exactly as they were
    for (const b of nonJson) expect(r.files.get(b.opFile) === copy[b.opFile] || r.discovery.bodies.some((x) => x.opFile === b.opFile && !x.skipped)).toBe(true);
    const validate = r.discovery.bodies.filter((b) => /\/validate(-file)?$/.test(b.route) && !b.skipped);
    const validateViews = r.report.entities.flatMap((e) => e.views.filter((v) => v.operations.some((o) => /Validate/.test(o))).map((v) => v.name));
    // CSV columns as a view: the csv body is an array of the export view, its columns are the view's properties
    let f = entityTreeFiles();
    f = put(f, 'api/model/CoreSymbol/views/export.yaml', { allOf: [{ $ref: '../CoreSymbol.yaml' }, { required: ['name'], properties: { id: false, scheduleId: false, updatedAt: false, volumeDigits: false } }] });
    f = put(f, 'api/paths/v1/core/symbols/export/getApiV1CoreSymbolsExport.yaml', { 'x-aspec-route': 'GET /api/v1/core/symbols/export', summary: 'CSV export', responses: { '200': { description: 'ok', content: { 'text/csv': { schema: { type: 'array', items: { $ref: '../../../../../model/CoreSymbol/views/export.yaml' } } } } } } });
    expect((await treeOf(f)).findings).toEqual([]);
    const doc = await ndoc(f);
    const csv = bodyOf(doc, '/api/v1/core/symbols/export', 'get', '/responses/200/content/text~1csv/schema');
    const columns = Object.keys(csv.items.properties);
    expect(columns).toEqual(['name', 'symbolGroup', 'baseAsset', 'quoteAsset', 'priceDigits']);
    measure(E, 'TC-07', { nonJsonBodiesInCbridge: byMedia, validateBodies: validate.length, viewsUsedByValidateOperations: validateViews.length, csvColumns: columns });
    note(E, `TC-07 classification on cBridge: ${nonJson.length} non-JSON bodies (${JSON.stringify(byMedia)}) stay as they are (CSV exports today are an empty object schema with a CSV example, multipart uploads a \`file\` part: not entity payloads). Validation endpoints (${validate.length} JSON bodies on */validate and */validate-file) are entity views: the request is the resource's input view, the response the same items with \`errors\`/\`warnings\` embedded as value entities (Error, Warning). Import results with counts stay in _schemas/ (envelope or not-entity). CSV columns as a view (EMD §8): a text/csv body whose schema is an array of an export view; the columns are the view's properties in entity order (shown here), so the mock and generators can serialize rows. cBridge's CSV headers are snake_case labels that are not the JSON field names (core_symbol, symbol_group, quote_asset for name, symbolGroup, quoteAsset), so the export view needs a per-field column label (proposed annotation \`x-aspec-column\`) and cBridge must change its 16 CSV bodies to this form (a decided change).`);
  });

  it('TC-E37-08 shared error models and shared error responses stay unchanged; error models never become entities', async () => {
    const r = await cbridgeInference();
    const copy = await cbridgeCopyFiles();
    const shared = Object.keys(copy).filter((p) => p.startsWith('api/shared/'));
    expect(shared.length).toBeGreaterThan(0);
    for (const p of shared) expect(r.files.get(p)).toBe(copy[p]);
    const errNames = new Set(Object.keys(copy).filter((p) => p.startsWith('api/shared/errors/')).map((p) => p.split('/').pop()!.replace('.yaml', '')));
    for (const e of r.report.entities) expect(errNames.has(e.name)).toBe(false);
    // no model file references shared/errors, and every error response of every operation is unchanged
    for (const [p, t] of r.files) if (p.startsWith('api/model/')) expect(t).not.toContain('shared/errors/');
    const { parseYaml, toValue } = await import('../../src/yaml/parse.ts');
    let errorResponses = 0;
    for (const [p, t] of r.files) {
      if (!copy[p] || !p.startsWith('api/paths/') || p.includes('/_schemas/') || p.includes('/_examples/')) continue;
      const a = toValue(parseYaml(copy[p]!)) as Obj, b = toValue(parseYaml(t)) as Obj;
      for (const [st, resp] of Object.entries((a.responses ?? {}) as Obj)) if (/^[45]/.test(st)) { errorResponses++; expect(b.responses[st]).toEqual(resp); }
    }
    measure(E, 'TC-08', { sharedFiles: shared.length, errorResponsesUnchanged: errorResponses });
  });

  it('TC-E37-09 webhook and callback payloads that are entity views: server-produced, so response position', async () => {
    let f = entityTreeFiles();
    const v = '../../../model/CoreSymbol/views/read.yaml';
    f = put(f, 'api/paths/_webhooks/symbolChanged/onSymbolChanged.yaml', { 'x-aspec-webhook': 'POST symbolChanged', summary: 'Symbol changed', requestBody: { content: json({ $ref: v }) }, responses: { '200': { description: 'ok' } } });
    f = edit(f, 'api/paths/v1/core/symbols/postApiV1CoreSymbols.yaml', (op) => {
      op.callbacks = { created: { '{$request.body#/callbackUrl}': { post: { requestBody: { content: json({ $ref: '../../../../model/CoreSymbol/views/read.yaml' }) }, responses: { '200': { description: 'ok', content: json({ $ref: '../../../../model/CoreSymbol/views/create.yaml' }) } } } } } };
    });
    const t = await treeOf(f);
    expect(t.findings).toEqual([]);
    const doc = await ndoc(f);
    const wh = getAt(doc, parsePointer('/webhooks/symbolChanged/post/requestBody/content/application~1json/schema')) as Obj;
    expect(Object.keys(wh.properties)).toContain('id'); // readOnly kept: the server sends it
    const cbReq = bodyOf(doc, '/api/v1/core/symbols', 'post', '/callbacks/created/{$request.body#~1callbackUrl}/post/requestBody/content/application~1json/schema');
    expect(Object.keys(cbReq.properties)).toContain('updatedAt');
    const cbResp = bodyOf(doc, '/api/v1/core/symbols', 'post', '/callbacks/created/{$request.body#~1callbackUrl}/post/responses/200/content/application~1json/schema');
    expect(Object.keys(cbResp.properties)).not.toContain('id'); // the callback response is produced by the client: request position
    // classification: a field made required in the read view is non-breaking for data the server produces
    const g = edit(f, 'api/model/CoreSymbol/views/read.yaml', (x) => { x.allOf[1].required.push('scheduleId'); });
    const r = await classifyEntityChange(t, await treeOf(g));
    const s = summary(r);
    measure(E, 'TC-09 classification', s);
    note(E, `TC-09: webhook request bodies and callback request bodies are produced by the API server, so the bundle treats them as response position (readOnly kept, writeOnly dropped) and a callback's response as request position. The v1.8 classifier agrees for callbacks (inverted) but classifies webhook request bodies with request semantics: making a field required in the read view gives ${JSON.stringify(s['webhook POST symbolChanged'] ?? {})} for the webhook against ${JSON.stringify(s['GET /api/v1/core/symbols/{}'] ?? {})} for GET. EMD and DD §6.8.4 must define webhook payloads as server-produced (response semantics) in the classifier too.`);
  });

  it('TC-E37-10 query parameters naming entity fields: a check against the list entity (proposed ME-014)', async () => {
    let f = entityTreeFiles();
    const op = 'api/paths/v1/core/symbols/getApiV1CoreSymbols.yaml';
    const t0 = await treeOf(f);
    const before = checkListParameters(t0);
    expect(before).toEqual([{ rule: 'ME-014', operationId: 'getApiV1CoreSymbols', file: op, parameter: 'sort', kind: 'sort-unchecked', entity: 'CoreSymbol' }]);
    f = edit(f, op, (v) => {
      v.parameters = v.parameters.map((p: Obj) => (p.name === 'sort' ? { ...p, schema: { type: 'string', enum: ['name', '-name', 'priceDigits', 'nmae'] } } : p));
      v.parameters.push({ name: 'symbolGroup', in: 'query', schema: { type: 'string' } }, { name: 'colour', in: 'query', schema: { type: 'string' } });
    });
    const after = checkListParameters(await treeOf(f));
    expect(after.map((x) => `${x.kind}:${x.value ?? x.parameter}`).sort()).toEqual(['filter-not-a-field:colour', 'sort-value-not-a-field:nmae', 'sort-value-not-a-field:priceDigits']);
    note(E, 'TC-10 decision: query parameters that name entity fields are in scope with a warning rule (proposed ME-014): for a list operation whose success response reaches the views of one entity, every `sort` enum value (optional leading `-`) must be a field the list view exposes (priceDigits is excluded by the summary view here), and every query parameter other than paging/search must be an entity field. A free-form `sort` string (cBridge today) is reported as unchecked; cBridge should declare its sort values as an enum to get the check.');
  });

  it('TC-E37-11 shared enum referenced from an entity and narrowed in a view: works and classifies', async () => {
    const f = entityTreeFiles();
    const g = edit(f, 'api/model/CoreSymbol/views/create.yaml', (v) => { v.allOf[1].properties.symbolGroup = { enum: ['fx', 'metals'] }; });
    expect((await treeOf(g)).findings).toEqual([]);
    const doc = await ndoc(g);
    const s = bodyOf(doc, '/api/v1/core/symbols', 'post', '/requestBody/content/application~1json/schema');
    expect(s.properties.symbolGroup).toEqual({ type: 'string', enum: ['fx', 'metals'] });
    const r = await classifyEntityChange(await treeOf(f), await treeOf(g));
    expect(summary(r)).toEqual({ 'POST /api/v1/core/symbols': { request: 'breaking' } });
    expect(r.endpoints[0]!.changes.map((c) => c.rule)).toEqual(['enum-value']);
    // a narrowing that is not a subset is an empty intersection: detected as a conflict
    const bad = edit(f, 'api/model/CoreSymbol/views/create.yaml', (v) => { v.allOf[1].properties.symbolGroup = { enum: ['stocks'] }; });
    const n = await normalizedTreeDoc(await treeOf(bad), { exclusions: 'drop', positions: 'drop' });
    expect(n.issues.some((i) => i.keyword === 'enum' && i.kind === 'conflict')).toBe(true);
    expect(isPlainObject(s)).toBe(true);
  });
});
