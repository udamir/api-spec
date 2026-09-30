import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseYamlText, stringify } from 'yaml';
import { MemoryStore } from '../../src/store/store.ts';
import { classifyStatus } from '../../src/oas/context.ts';
import { splitPlanner, runSplitGate } from '../../src/split/split.ts';
import { discriminatorValues } from '../../src/split/discriminators.ts';
import { loadTree } from '../../src/layout/tree.ts';
import { sampleTreeFiles } from '../../test/harness/sampleTree.ts';
import { availableCorpus, CORPUS } from '../../test/corpus/corpus.ts';
import { measure, note, POC_ROOT, REPO_ROOT } from '../lib.ts';
import { expectRoundTrip, gateAvailable, has, plannedOf, split, tf, treeFiles } from './splitHelpers.ts';

const E = 'E-05';
const fx = (n: string) => join(POC_ROOT, 'E-05', 'fixtures', n);
const place = (r: Awaited<ReturnType<typeof split>>, c: string) => r.placements.find((p) => p.component === c)!;

describe('E-05 placement fixpoint and operation planning', () => {
  it('TC-E05-01 pure string enum used by 3 operations is shared under its own name', async () => {
    const r = await split(fx('tc01-enum.yaml'));
    expect(place(r, 'Status')).toMatchObject({ kind: 'enum', operations: ['createOrder', 'getOrder', 'listOrders'] });
    expect(tf(r, 'shared/enums/Status.yaml').value).toEqual({ type: 'string', enum: ['pending', 'paid', 'shipped'] });
    expect((tf(r, 'operations/listOrders/operation.yaml').value.parameters as { schema: unknown }[])[0]!.schema).toEqual({ $ref: '../../shared/enums/Status.yaml' });
    expect(tf(r, 'operations/listOrders/schemas/Order.yaml').text).toContain('$ref: ../../../shared/enums/Status.yaml');
    await expectRoundTrip(r, E);
  });

  it('TC-E05-02 nullable enum (type array with null, null among the values) is shared and IS-003 clean', async () => {
    const r = await split(fx('tc02-nullable-enum.yaml'));
    expect(place(r, 'Color').kind).toBe('enum');
    expect(tf(r, 'shared/enums/Color.yaml').value).toMatchObject({ type: ['string', 'null'], enum: ['red', 'green', null] });
    expect(r.findings.filter((f) => f.rule === 'IS-003')).toEqual([]);
    await expectRoundTrip(r, E);
  });

  it('TC-E05-03 enum with pattern is copied locally and the report names pattern as the blocking keyword', async () => {
    const r = await split(fx('tc03-enum-pattern.yaml'));
    expect(place(r, 'Code')).toMatchObject({ kind: 'copies', blocking: ['pattern'] });
    expect(has(r, 'shared/enums/Code.yaml')).toBe(false);
    expect(has(r, 'operations/getA/schemas/GetACode.yaml') && has(r, 'operations/getB/schemas/GetBCode.yaml')).toBe(true);
    const f = r.findings.find((x) => x.rule === 'IS-003')!;
    expect(f.level).toBe('I');
    expect(f.actual).toEqual(['pattern']);
    expect(f.message.text).toContain('pattern');
    await expectRoundTrip(r, E);
  });

  it('TC-E05-04 Email with format/maxLength used as property and parameter goes to shared/types', async () => {
    const r = await split(fx('tc04-simple-type.yaml'));
    expect(place(r, 'Email').kind).toBe('type');
    expect(tf(r, 'shared/types/Email.yaml').value).toEqual({ type: 'string', format: 'email', maxLength: 254 });
    expect(tf(r, 'operations/listUsers/schemas/User.yaml').value).toEqual({ type: 'object', properties: { email: { $ref: '../../../shared/types/Email.yaml' } } });
    await expectRoundTrip(r, E);
  });

  it('TC-E05-05 scalar also used as a text/plain response root: shared for non-root uses, local copy for the root use linked copy-of to the shared file', async () => {
    const r = await split(fx('tc05-type-root.yaml'));
    expect(place(r, 'Email')).toMatchObject({ kind: 'type', localCopies: ['getEmail'] });
    const local = tf(r, 'operations/getEmail/schemas/GetEmailEmail.yaml');
    expect(local.links).toEqual([{ kind: 'copy-of', target: '../../../shared/types/Email.yaml' }]);
    expect(tf(r, 'shared/types/Email.yaml').links).toEqual([{ kind: 'copy', target: '../../operations/getEmail/schemas/GetEmailEmail.yaml' }]);
    expect((tf(r, 'operations/listUsers/operation.yaml').value.parameters as { schema: unknown }[])[0]!.schema).toEqual({ $ref: '../../shared/types/Email.yaml' });
    expect(r.copyGroups).toContainEqual({ component: 'Email', origin: 'api/shared/types/Email.yaml', members: ['api/operations/getEmail/schemas/GetEmailEmail.yaml'] });
    await expectRoundTrip(r, E);
  });

  it('TC-E05-06 scalar in split.localTypes is copied locally', async () => {
    const r = await split(fx('tc06-local-types.yaml'), { manifest: { split: { localTypes: ['Sku'] } as never } });
    expect(place(r, 'Sku')).toMatchObject({ kind: 'copies', reason: 'split.localTypes' });
    expect(has(r, 'operations/getA/schemas/Sku.yaml')).toBe(true);
    expect(treeFiles(r, 'shared/types/')).toEqual([]);
    const without = await split(fx('tc06-local-types.yaml'));
    expect(place(without, 'Sku').kind).toBe('type');
    await expectRoundTrip(r, E);
  });

  it('TC-E05-07 Error + FieldError + ErrorCode used only in 4xx/5xx go to shared/errors and shared/enums', async () => {
    const r = await split(fx('tc07-errors.yaml'));
    expect([place(r, 'Error').kind, place(r, 'FieldError').kind, place(r, 'ErrorCode').kind]).toEqual(['error', 'error', 'enum']);
    expect(tf(r, 'shared/errors/Error.yaml').value).toEqual({ type: 'object', required: ['code'], properties: { code: { $ref: '../enums/ErrorCode.yaml' }, fields: { type: 'array', items: { $ref: './FieldError.yaml' } } } });
    expect(has(r, 'shared/errors/FieldError.yaml') && has(r, 'shared/enums/ErrorCode.yaml')).toBe(true);
    expect(r.demotions).toEqual([]);
    await expectRoundTrip(r, E);
  });

  it('TC-E05-08 FieldError also used in a 200 batch payload: FieldError copied, Error demoted, both demotions reported with the causing use', async () => {
    const r = await split(fx('tc08-error-demotion.yaml'));
    expect(place(r, 'FieldError').kind).toBe('copies');
    expect(place(r, 'Error').kind).toBe('copies');
    expect(r.demotions.map((d) => ({ c: d.component, reason: d.reason, cause: d.cause }))).toEqual([
      { c: 'FieldError', reason: 'used-outside-errors', cause: { operationId: 'postBatch', useClass: 'success', via: 'BatchResult' } },
      { c: 'Error', reason: 'references-local', cause: { member: 'FieldError' } },
    ]);
    expect(treeFiles(r, 'shared/errors/')).toEqual([]);
    expect(r.findings.filter((f) => f.message.template === 'split-demotion').map((f) => f.location.pointer)).toEqual(['/components/schemas/FieldError', '/components/schemas/Error']);
    expect(tf(r, 'operations/getA/schemas/GetAError.yaml').value).toMatchObject({ properties: { fields: { items: { $ref: './GetAFieldError.yaml' } } } });
    await expectRoundTrip(r, E);
  });

  it('TC-E05-09 207 multi-status with oneOf [Item, Error]: local copy of Error linked copy-of to shared/errors/Error.yaml', async () => {
    const r = await split(fx('tc09-multi-status.yaml'));
    expect(place(r, 'Error')).toMatchObject({ kind: 'error', localCopies: ['postItems'] });
    const op = tf(r, 'operations/postItems/operation.yaml').value as { responses: Record<string, { content: Record<string, { schema: unknown }> }> };
    expect(op.responses['207']!.content['application/json']!.schema).toEqual({ type: 'array', items: { oneOf: [{ $ref: './schemas/PostItemsItem.yaml' }, { $ref: './schemas/PostItemsError.yaml' }] } });
    expect(op.responses['400']!.content['application/json']!.schema).toEqual({ $ref: '../../shared/errors/Error.yaml' });
    expect(tf(r, 'operations/postItems/schemas/PostItemsError.yaml').links).toEqual([{ kind: 'copy-of', target: '../../../shared/errors/Error.yaml' }]);
    expect(tf(r, 'shared/errors/Error.yaml').links).toEqual([{ kind: 'copy', target: '../../operations/postItems/schemas/PostItemsError.yaml' }]);
    note(E, 'DD §6.13.4 gap resolved by interpretation (TC-E05-08 vs TC-E05-09): step 2 makes a schema an error candidate only when its context set is error-only, which would copy Error everywhere in the 207 case, while HLD §2.3 and TC-E05-09 keep it shared with a local copy for the batch/207 use. Implemented rule: an error model used *directly* by an operation (inline in operation.yaml) in a non-error position stays shared and that operation gets a local copy (with local copies of its error-model closure) linked copy-of to the shared file, like the body-root use of a simple type; an error model reached in a non-error context *through another component* (TC-E05-08: FieldError via BatchResult) is copied, and candidates whose closure contains it are demoted. Proposal: state this direct/indirect distinction in DD §6.13.4 step 2 and step 3.');
    await expectRoundTrip(r, E);
  });

  it('TC-E05-10 default as the only outcome is success; default next to 200 or 302 is an error', async () => {
    expect(classifyStatus(['default']).get('default')).toBe('success');
    expect(classifyStatus(['200', 'default']).get('default')).toBe('error');
    expect(classifyStatus(['302', 'default']).get('default')).toBe('error');
    const r = await split(fx('tc10-default.yaml'));
    expect([place(r, 'OnlyDefaultBody').kind, place(r, 'With200Default').kind, place(r, 'With302Default').kind]).toEqual(['copies', 'error', 'error']);
    expect(has(r, 'operations/onlyDefault/schemas/OnlyDefaultBody.yaml')).toBe(true);
    expect(has(r, 'shared/errors/With200Default.yaml') && has(r, 'shared/errors/With302Default.yaml')).toBe(true);
    await expectRoundTrip(r, E);
  });

  it('TC-E05-11 Customer shared by 3 operations: 3 copies <Op>Customer, origin in the first operation by code point, copy-of/copy lines', async () => {
    const r = await split(fx('tc11-copies.yaml'));
    const copies = plannedOf(r, 'copy').find((p) => p.component === 'Customer')!.copies.map((c) => c.name);
    expect(copies).toEqual(['V1CreateOrderCustomer', 'V1GetOrderCustomer', 'V1ListOrdersCustomer']);
    const origin = tf(r, 'operations/v1CreateOrder/schemas/V1CreateOrderCustomer.yaml');
    expect(origin.links).toEqual([
      { kind: 'copy', target: '../../v1GetOrder/schemas/V1GetOrderCustomer.yaml' },
      { kind: 'copy', target: '../../v1ListOrders/schemas/V1ListOrdersCustomer.yaml' },
    ]);
    expect(tf(r, 'operations/v1ListOrders/schemas/V1ListOrdersCustomer.yaml').links).toEqual([{ kind: 'copy-of', target: '../../v1CreateOrder/schemas/V1CreateOrderCustomer.yaml' }]);
    expect(r.copyGroups.find((g) => g.component === 'Customer')).toEqual({ component: 'Customer', origin: 'api/operations/v1CreateOrder/schemas/V1CreateOrderCustomer.yaml', members: ['api/operations/v1GetOrder/schemas/V1GetOrderCustomer.yaml', 'api/operations/v1ListOrders/schemas/V1ListOrdersCustomer.yaml'] });
    // Order reached by two operations: copies named with the prefix, origin v1GetOrder (first of v1GetOrder, v1ListOrders)
    expect(tf(r, 'operations/v1ListOrders/schemas/V1ListOrdersOrder.yaml').links).toEqual([{ kind: 'copy-of', target: '../../v1GetOrder/schemas/V1GetOrderOrder.yaml' }]);
    await expectRoundTrip(r, E);
  });

  it('TC-E05-12 mutually recursive Node/Edge shared by 2 operations are copied together, references stay inside each operation', async () => {
    const r = await split(fx('tc12-recursive.yaml'));
    for (const op of ['getEdge', 'getGraph']) {
      const P = op === 'getEdge' ? 'GetEdge' : 'GetGraph';
      expect(tf(r, `operations/${op}/schemas/${P}Node.yaml`).value).toMatchObject({ properties: { edges: { items: { $ref: `./${P}Edge.yaml` } } } });
      expect(tf(r, `operations/${op}/schemas/${P}Edge.yaml`).value).toMatchObject({ properties: { to: { $ref: `./${P}Node.yaml` } } });
    }
    expect(r.copyGroups.map((g) => g.component).sort()).toEqual(['Edge', 'Node']);
    await expectRoundTrip(r, E);
  });

  it('TC-E05-13 schema reached by no operation goes to exports/ with its examples inline', async () => {
    const r = await split(fx('tc13-export.yaml'));
    expect(place(r, 'LegacyAuditRecord').kind).toBe('export');
    const ex = tf(r, 'exports/LegacyAuditRecord.yaml').value;
    expect(ex).toMatchObject({ properties: { kind: { $ref: './AuditKind.yaml' } }, examples: [{ at: '2026-01-01T00:00:00Z', kind: 'login' }] });
    expect(place(r, 'AuditKind').kind).toBe('export');
    await expectRoundTrip(r, E);
  });

  it('TC-E05-14 unused components/parameters/X: SP-001 stop; with --drop-unused removed and listed as a planned removal', async () => {
    const r = await split(fx('tc14-unused-parameter.yaml'));
    expect(r.stopped?.rule).toBe('SP-001');
    expect(r.files.size).toBe(0);
    expect(r.findings.filter((f) => f.rule === 'SP-001').map((f) => f.location.pointer)).toEqual(['/components/parameters/X']);
    const d = await split(fx('tc14-unused-parameter.yaml'), { dropUnused: true });
    expect(d.stopped).toBeUndefined();
    expect(plannedOf(d, 'removal')).toEqual([{ type: 'removal', component: 'X', componentKind: 'parameters' }]);
    expect((tf(d, 'operations/getA/operation.yaml').value.parameters as unknown[])[0]).toEqual({ name: 'limit', in: 'query', schema: { type: 'integer' } });
    await expectRoundTrip(d, E);
  });

  it('TC-E05-15 --keep-shared Address pulls Geo into the exceptions (migration, +180 days) and the report notes Geo', async () => {
    const r = await split(fx('tc15-keep-shared.yaml'), { keepShared: ['Address'], asOf: '2026-09-28' });
    expect([place(r, 'Address').kind, place(r, 'Geo').kind]).toEqual(['exception', 'exception']);
    expect(has(r, 'shared/schemas/Address.yaml') && has(r, 'shared/schemas/Geo.yaml')).toBe(true);
    expect(tf(r, 'shared/schemas/Address.yaml').value).toMatchObject({ properties: { geo: { $ref: './Geo.yaml' } } });
    expect((tf(r, 'apispectree.yaml').value as { sharing: unknown }).sharing).toEqual({ exceptions: [
      { name: 'Address', reason: 'migration', expires: '2027-03-27' },
      { name: 'Geo', reason: 'migration', expires: '2027-03-27' },
    ] });
    expect(r.exceptionsAdded).toEqual([{ name: 'Geo', reason: 'migration', via: 'Address' }]);
    await expectRoundTrip(r, E);
  });

  it('TC-E05-16 discriminator without mapping: explicit mapping with original names pointing at the copies; facts equal', async () => {
    const r = await split(fx('tc16-discriminator.yaml'));
    expect(r.discriminatorMappings).toEqual([{ owner: '/components/schemas/Pet', added: { Cat: '#/components/schemas/Cat', Dog: '#/components/schemas/Dog' } }]);
    expect(tf(r, 'operations/getPet/schemas/GetPetPet.yaml').value).toMatchObject({ discriminator: { propertyName: 'petType', mapping: { Cat: './GetPetCat.yaml', Dog: './GetPetDog.yaml' } } });
    expect(tf(r, 'operations/createPet/schemas/CreatePetPet.yaml').value).toMatchObject({ discriminator: { mapping: { Cat: './CreatePetCat.yaml', Dog: './CreatePetDog.yaml' } } });
    const before = discriminatorValues(r.inputDoc);
    expect(before.map((d) => Object.keys(d.values).sort())).toEqual([['Cat', 'Dog']]);
    await expectRoundTrip(r, E); // the gate compares the discriminator facts (value → selected structure) before and after
  });

  it('TC-E05-17 $ref Email with a maxLength sibling becomes a derived local schema with merged keywords and derived-from/derived lines', async () => {
    const r = await split(fx('tc17-validation-sibling.yaml'));
    expect(tf(r, 'operations/createUser/schemas/User.yaml').value).toEqual({ type: 'object', properties: { email: { $ref: './UserEmail.yaml', description: 'Work email' } } });
    const d = tf(r, 'operations/createUser/schemas/UserEmail.yaml');
    expect(d.value).toEqual({ type: 'string', format: 'email', maxLength: 50 });
    expect(d.links).toEqual([{ kind: 'derived-from', target: '../../../shared/types/Email.yaml' }]);
    expect(tf(r, 'shared/types/Email.yaml').links).toEqual([{ kind: 'derived', target: '../../operations/createUser/schemas/UserEmail.yaml' }]);
    expect(plannedOf(r, 'promotion')).toEqual([{ type: 'promotion', source: { file: '<input>', pointer: '/components/schemas/User/properties/email' }, name: 'UserEmail', file: 'api/operations/createUser/schemas/UserEmail.yaml' }]);
    await expectRoundTrip(r, E, { gate: false });
  });

  it('TC-E05-17 round-trip gate accepts the derived schema of an overlapping validation sibling', async () => {
    if (!(await gateAvailable())) return;
    const r = await split(fx('tc17-validation-sibling.yaml'));
    const g = await runSplitGate(r);
    if (!g?.ok) note(E, `TC-E05-17 gate gap (Track A2): the effective model merges $ref siblings only when they are disjoint from the target's keywords, so {$ref: Email(maxLength 254), maxLength: 50} and the derived schema {maxLength: 50} (the HLD's own SC-012 example) compare unequal. Proposal: merge monotone bounds (min of max*, max of min*), enum intersection and required union in the model, or add a 'derived' planned-change apply rule. Difference: ${JSON.stringify(g?.differences[0])}`);
    expect(g?.differences).toEqual([]);
  });

  it('TC-E05-18 $ref to a shared enum with default becomes a derived local enum (decision 38)', async () => {
    const r = await split(fx('tc18-default-sibling.yaml'));
    const op = tf(r, 'operations/listUsers/operation.yaml').value as { parameters: { schema: unknown }[] };
    expect(op.parameters[0]!.schema).toEqual({ $ref: './schemas/ListUsersParamStatus.yaml' });
    const d = tf(r, 'operations/listUsers/schemas/ListUsersParamStatus.yaml');
    expect(d.value).toEqual({ type: 'string', default: 'active', enum: ['active', 'blocked'] });
    expect(d.links).toEqual([{ kind: 'derived-from', target: '../../../shared/enums/Status.yaml' }]);
    expect(place(r, 'Status').kind).toBe('enum');
    await expectRoundTrip(r, E);
  });

  it('TC-E05-19 $ref Email with a description sibling keeps the sibling next to the $ref, no promotion', async () => {
    const r = await split(fx('tc19-annotation-sibling.yaml'));
    const op = tf(r, 'operations/listUsers/operation.yaml').value as { parameters: { schema: unknown }[] };
    expect(op.parameters[0]!.schema).toEqual({ $ref: '../../shared/types/Email.yaml', description: 'Filter by email' });
    expect(plannedOf(r, 'promotion')).toEqual([]);
    await expectRoundTrip(r, E);
  });

  it('TC-E05-20 operation without operationId gets <method><PathPascal> and a planned change', async () => {
    const r = await split(fx('tc20-generated-id.yaml'));
    expect(treeFiles(r, 'operations/').sort()).toEqual(['operations/getApiV1UsersByUserId/operation.yaml', 'operations/getApiV1UsersSlash/operation.yaml']);
    expect(plannedOf(r, 'generated-operation-id')).toEqual([
      { type: 'generated-operation-id', route: 'GET /api/v1/users/{userId}', operationId: 'getApiV1UsersByUserId' },
      { type: 'generated-operation-id', route: 'GET /api/v1/users/', operationId: 'getApiV1UsersSlash' },
    ]);
    await expectRoundTrip(r, E);
  });

  it('TC-E05-21 push-down respects operation-level parameter and server overrides; path-level summary and empty Path Items go to x-apispectree-paths', async () => {
    const r = await split(fx('tc21-push-down.yaml'));
    const get = tf(r, 'operations/getItem/operation.yaml').value as { parameters: { name: string; description?: string }[]; servers: unknown };
    const del = tf(r, 'operations/deleteItem/operation.yaml').value as { parameters: { name: string; description?: string }[]; servers: unknown };
    expect(get.parameters.find((p) => p.name === 'id')!.description).toBe('operation-level id');
    expect(get.parameters.map((p) => p.name)).toEqual(['id', 'X-Trace']);
    expect(del.parameters.find((p) => p.name === 'id')!.description).toBe('path-level id');
    expect(get.servers).toEqual([{ url: 'https://path-level.example.com' }]);
    expect(del.servers).toEqual([{ url: 'https://op-level.example.com' }]);
    expect(tf(r, 'openapi.yaml').value['x-apispectree-paths']).toEqual({
      '/items/{id}': { summary: 'One item', 'x-owner': 'team-a' },
      '/status': { summary: 'Path item without operations', parameters: [{ name: 'v', in: 'query', schema: { type: 'string' } }] },
    });
    await expectRoundTrip(r, E);
  });

  it('TC-E05-22 Path Item $ref used under two paths stops with OA-002 and the split.operationIds hint', async () => {
    const r = await split(fx('tc22-path-item-ref.yaml'));
    expect(r.stopped?.rule).toBe('OA-002');
    const f = r.findings.find((x) => x.rule === 'OA-002')!;
    expect(f.remediation.action).toContain('split.operationIds');
    const fixed = await split(fx('tc22-path-item-ref.yaml'), { manifest: { split: { operationIds: { 'GET /v2/ping': 'pingV2' } } as never } });
    expect(fixed.stopped).toBeUndefined();
    expect(treeFiles(fixed, 'operations/').sort()).toEqual(['operations/ping/operation.yaml', 'operations/pingV2/operation.yaml']);
    // The input operationId `ping` is duplicated, so the override is scoped to its route (a global rename would also
    // rename the other `ping`; found on the cBridge contract).
    expect(plannedOf(fixed, 'rename')).toEqual([]);
    expect(plannedOf(fixed, 'generated-operation-id')).toContainEqual({ type: 'generated-operation-id', route: 'GET /v2/ping', operationId: 'pingV2' });
    if (await gateAvailable()) expect((await runSplitGate(fixed))?.differences).toEqual([]);
  });

  it('TC-E05-23 Link operationRef is converted to the target operationId', async () => {
    const r = await split(fx('tc23-operation-ref.yaml'));
    const op = tf(r, 'operations/createUser/operation.yaml').value as { responses: Record<string, { links: Record<string, unknown> }> };
    expect(op.responses['201']!.links.GetUser).toEqual({ operationId: 'getUser', parameters: { id: '$response.body#/id' } });
    await expectRoundTrip(r, E, { gate: false });
  });

  it('TC-E05-23 round-trip gate accepts the operationRef → operationId conversion', async () => {
    if (!(await gateAvailable())) return;
    const r = await split(fx('tc23-operation-ref.yaml'));
    const g = await runSplitGate(r);
    if (!g?.ok) note(E, `TC-E05-23 gate gap (Track A2 / DD §5.6): converting a Link operationRef to operationId (HLD §3.2 step 5) has no planned-change type and the model compares Link objects literally. Proposal: the model resolves operationRef and operationId to the same operation identity (route key), or a 'link-conversion' planned change. Difference: ${JSON.stringify(g?.differences[0])}`);
    expect(g?.differences).toEqual([]);
  });

  it('TC-E05-24 determinism: shuffled component and path order give an identical tree', async () => {
    const text = readFileSync(fx('tc24-determinism.yaml'), 'utf8');
    const doc = parseYamlText(text) as Record<string, Record<string, Record<string, unknown>>>;
    const shuffled = structuredClone(doc);
    shuffled.paths = Object.fromEntries(Object.entries(doc.paths!).reverse());
    const sch = doc.components!.schemas as Record<string, unknown>;
    const keys = Object.keys(sch);
    shuffled.components!.schemas = Object.fromEntries([...keys.slice(3), ...keys.slice(0, 3)].reverse().map((k) => [k, sch[k]]));
    const a = await splitPlanner({ store: new MemoryStore({ 'in/openapi.yaml': text }), entry: 'in/openapi.yaml' }, { asOf: '2026-09-28' });
    const b = await splitPlanner({ store: new MemoryStore({ 'in/openapi.yaml': stringify(shuffled) }), entry: 'in/openapi.yaml' }, { asOf: '2026-09-28' });
    expect(a.stopped).toBeUndefined();
    expect([...b.files.keys()]).toEqual([...a.files.keys()]);
    for (const [k, v] of a.files) expect(b.files.get(k)).toBe(v);
    expect(b.planned).toEqual(a.planned);
    await expectRoundTrip(a, E);
  });

  it('TC-E05-24 bundle → split of the harness sample tree reproduces it byte for byte (except link comments)', async () => {
    const orig = sampleTreeFiles();
    const { assemble } = await import('../../src/assemble/assemble.ts');
    const fromTree = await import('../../src/compare/fromTree.ts').catch(() => undefined);
    const tree = await loadTree(new MemoryStore(orig));
    const doc = fromTree ? fromTree.compareInputFromTree(tree).doc : assemble(tree, { keepExampleRefs: false }).doc;
    const r = await splitPlanner({ store: new MemoryStore({ 'in/openapi.yaml': stringify(doc) }), entry: 'in/openapi.yaml' }, { asOf: '2026-09-28', manifest: { name: 'orders-api' } as never });
    expect(r.stopped).toBeUndefined();
    expect([...r.files.keys()].sort()).toEqual(Object.keys(orig).sort());
    const strip = (t: string) => t.replace(/^# apispectree:.*\n/gm, '');
    for (const [k, v] of Object.entries(orig)) expect({ k, t: r.files.get(k) }).toEqual({ k, t: k.includes('/schemas/') ? expect.any(String) : v });
    for (const [k, v] of Object.entries(orig)) expect(strip(r.files.get(k)!)).toBe(strip(v));
    note(E, 'bundle → split reproduces the harness sample tree (callbacks with operationIds, webhook, link, example files, discriminator, shared enums/types/errors, security scheme, export) byte for byte, except the copy-group link comments: a bundle carries no link information, so the three Customer copies come back as unrelated single-operation schemas. Sync must pin links from the tree (Track D), and a plain re-split of a bundle cannot restore copy groups.');
    await expectRoundTrip(r, E);
  });

  it('TC-E05-25 corpus run: every contract terminates, iterations ≤ components, demotions listed; fan-out measured', async () => {
    const avail = availableCorpus();
    if (avail.length === 0) { note(E, 'TC-E05-25: corpus cache empty; run npx tsx test/corpus/fetch.ts'); return; }
    const table: Record<string, unknown>[] = [];
    for (const e of CORPUS) {
      if (!avail.includes(e)) { note(E, `TC-E05-25: corpus contract ${e.id} not in the cache`); continue; }
      const p = spawnSync(process.execPath, ['--max-old-space-size=14000', '--import', 'tsx', join(POC_ROOT, 'E-05', 'corpusRun.ts'), e.id], { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 1 << 26, timeout: 45 * 60_000 });
      const last = (p.stdout ?? '').trim().split('\n').pop() ?? '';
      let s: Record<string, unknown>;
      try { s = JSON.parse(last); } catch { note(E, `TC-E05-25: ${e.id} could not be split: exit ${p.status} signal ${p.signal} ${String(p.stderr).slice(-400)}`); table.push({ id: e.id, failed: true }); continue; }
      table.push(s);
      measure(E, `corpus.${e.id}`, s);
      if (s.stopped) { note(E, `TC-E05-25: ${e.id} stopped: ${JSON.stringify(s.stopped)} ${JSON.stringify(s.errorFindings)}`); continue; }
      expect(s.fixpointIterations as number).toBeLessThanOrEqual(Math.max(2, s.components as number));
      if ((s.demotions as number) > 0) expect((s.demotionSample as unknown[]).length).toBeGreaterThan(0);
    }
    measure(E, 'corpusFanOut', table.map((s) => ({ id: s.id, files: s.files, operationFolders: s.operationFolders, copiesMedian: (s.copiesPerComponent as { median?: number } | undefined)?.median, copiesP95: (s.copiesPerComponent as { p95?: number } | undefined)?.p95, copiesMax: (s.copiesPerComponent as { max?: number } | undefined)?.max, largestCopyGroup: s.largestCopyGroup, treeBytes: s.treeBytes, fixpointIterations: s.fixpointIterations, planningMs: s.planningMs, demotions: s.demotions, stopped: s.stopped ?? s.failed ?? null })));
    const big = table.filter((s) => typeof s.files === 'number').sort((a, b) => (b.treeBytes as number) - (a.treeBytes as number))[0];
    if (big) note(E, `Decision 39 input (corpus fan-out, full-copy policy): ${table.map((s) => `${s.id}: ${s.files} files / ${Math.round((s.treeBytes as number) / 1e6)} MB, copies per formerly shared component median ${(s.copiesPerComponent as { median: number })?.median} p95 ${(s.copiesPerComponent as { p95: number })?.p95} max ${(s.copiesPerComponent as { max: number })?.max}, largest copy group ${s.largestCopyGroup}, planning ${s.planningMs} ms`).join('; ')}. The largest tree (${big.id}) shows that copying every non-shareable component into every operation that reaches it multiplies the tree size by orders of magnitude for contracts with large shared business models (for example Stripe's expandable objects); emission time is dominated by the canonical serializer (about 1 ms per file).`);
    expect(table.filter((s) => s.failed || s.stopped)).toEqual([]);
  }, 4 * 3600_000);
});
