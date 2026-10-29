import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { compileSchema } from '../../src/util/ajv.ts';
import { normalizeSchema, unsatisfiable, intersect, flatten, type MergeIssue, type Position } from '../../src/entity/semantics/normalize.ts';
import { compose } from '../../src/compose/compose.ts';
import { OriginIndex } from '../../src/assemble/assemble.ts';
import { measure, note } from '../lib.ts';
import { isPlainObject } from '../../src/util/canon.ts';
import { bundleTree } from '../../src/bundle/bundle.ts';
import { runGate } from '../../src/compare/gates.ts';
import { normalizeDoc, normalizedTreeDoc } from '../../src/entity/semantics/bundle.ts';
import { entityTreeFiles } from '../../test/harness/entityTree.ts';
import { cbridgeInference, treeOfFiles } from '../E-32/cbridge.ts';

type Obj = Record<string, unknown>;
const E = 'E-35';

/** Raw view as a standard validator sees it: `allOf: [entity, override]` with the entity under `$defs`. */
const rawView = (entity: Obj, override: Obj | undefined, top: Obj = {}): Obj => ({ $defs: { E: entity }, allOf: [{ $ref: '#/$defs/E' }, ...(override ? [override] : [])], ...top });
const normalized = (entity: Obj, override: Obj | undefined, position: Position | undefined, opts: { exclusions?: 'drop' | 'forbid'; positions?: 'drop' | 'forbid' | 'off' } = {}, issues: MergeIssue[] = [], top: Obj = {}) =>
  normalizeSchema({ allOf: [{ $ref: '#/$defs/E' }, ...(override ? [override] : [])], ...top }, position, { resolve: (r) => (r === '#/$defs/E' ? entity : undefined), ...opts }, issues) as Obj;

// ---------------------------------------------------------------------------------------------------------------------
// generators (H5 is track X's; this experiment needs only single entities and views, generated here with fast-check)

interface FieldSpec { name: string; kind: 'int' | 'str' | 'bool' | 'enum' | 'nullable'; lo: number; hi: number; readOnly: boolean }
const NAMES = ['id', 'name', 'code', 'size', 'digits', 'kind', 'flag', 'note', 'rank', 'limit'];
const fieldArb: fc.Arbitrary<FieldSpec> = fc.record({
  name: fc.constantFrom(...NAMES),
  kind: fc.constantFrom('int', 'str', 'bool', 'enum', 'nullable'),
  lo: fc.integer({ min: 0, max: 5 }),
  hi: fc.integer({ min: 6, max: 20 }),
  readOnly: fc.boolean(),
}) as fc.Arbitrary<FieldSpec>;
const ENUM = ['a', 'b', 'c', 'd'];
function fieldSchema(f: FieldSpec): Obj {
  const ro = f.readOnly ? { readOnly: true } : {};
  switch (f.kind) {
    case 'int': return { type: 'integer', minimum: f.lo, maximum: f.hi, ...ro };
    case 'str': return { type: 'string', minLength: f.lo, maxLength: f.hi, ...ro };
    case 'bool': return { type: 'boolean', ...ro };
    case 'enum': return { type: 'string', enum: ENUM, ...ro };
    case 'nullable': return { type: ['string', 'null'], maxLength: f.hi, ...ro };
  }
}
interface Case { entity: Obj; override: Obj; fields: FieldSpec[]; excluded: string[]; position: Position }
const caseArb: fc.Arbitrary<Case> = fc.uniqueArray(fieldArb, { minLength: 2, maxLength: 8, selector: (f) => f.name }).chain((fields) => {
  const names = fields.map((f) => f.name);
  return fc.record({
    excluded: fc.subarray(names),
    required: fc.subarray(names),
    tighten: fc.subarray(names),
    shift: fc.integer({ min: 1, max: 4 }),
    position: fc.constantFrom<Position>('request', 'response'),
  }).map(({ excluded, required, tighten, shift, position }) => {
    const entity: Obj = { type: 'object', properties: Object.fromEntries(fields.map((f) => [f.name, fieldSchema(f)])) };
    const props: Obj = {};
    for (const n of excluded) props[n] = false;
    for (const n of tighten) {
      if (excluded.includes(n)) continue;
      const f = fields.find((x) => x.name === n)!;
      if (f.kind === 'int') props[n] = { maximum: f.hi - shift, minimum: f.lo + 1 };
      else if (f.kind === 'str') props[n] = { maxLength: f.hi - shift };
      else if (f.kind === 'enum') props[n] = { enum: ENUM.slice(0, 2) };
      else if (f.kind === 'nullable') props[n] = { type: 'string' };
    }
    // ME-007 forbids requiring an excluded field: the generator follows the rule
    const req = required.filter((n) => !excluded.includes(n));
    const override: Obj = { ...(req.length ? { required: req } : {}), ...(Object.keys(props).length ? { properties: props } : {}) };
    return { entity, override, fields, excluded, position };
  });
});
function valueArb(f: FieldSpec): fc.Arbitrary<unknown> {
  const wrong = fc.constantFrom<unknown>('x', 3, true, null, [], {});
  switch (f.kind) {
    case 'int': return fc.oneof(fc.integer({ min: -2, max: 25 }), wrong);
    case 'str': return fc.oneof(fc.string({ maxLength: 22 }), wrong);
    case 'bool': return fc.oneof(fc.boolean(), wrong);
    case 'enum': return fc.oneof(fc.constantFrom(...ENUM, 'z'), wrong);
    case 'nullable': return fc.oneof(fc.string({ maxLength: 22 }), fc.constant(null), wrong);
  }
}
const instancesArb = (c: Case) => fc.array(
  fc.tuple(...c.fields.map((f) => fc.option(valueArb(f), { nil: undefined })), fc.option(fc.integer(), { nil: undefined })).map((vals) => {
    const o: Obj = {};
    c.fields.forEach((f, i) => { if (vals[i] !== undefined) o[f.name] = vals[i]; });
    if (vals[c.fields.length] !== undefined) o.unknownExtra = vals[c.fields.length];
    return o as unknown;
  }),
  { minLength: 20, maxLength: 20 },
);

/** Why raw and normalized may disagree on an instance (the documented position and exclusion cases). */
function explain(c: Case, inst: unknown): string | undefined {
  if (!inst || typeof inst !== 'object' || Array.isArray(inst)) return undefined;
  const keys = Object.keys(inst);
  if (keys.some((k) => c.excluded.includes(k))) return 'excluded-field-present';
  const hidden = c.fields.filter((f) => (c.position === 'request' ? f.readOnly : false)).map((f) => f.name);
  if (keys.some((k) => hidden.includes(k))) return 'readOnly-in-request';
  // OpenAPI 3.x: a required readOnly property is required in responses only, so the request schema drops the requirement
  const req = Array.isArray(c.override.required) ? (c.override.required as string[]) : [];
  if (req.some((r) => hidden.includes(r) && !keys.includes(r))) return 'readOnly-required-in-request';
  return undefined;
}

describe('E-35 view semantics: validator differential (Ajv 2020-12)', () => {
  it('TC-E35-01 property test: raw view and normalized schema agree except the documented cases', () => {
    const tally = { cases: 0, instances: 0, forbidDisagree: 0, dropDisagree: 0, byReason: {} as Record<string, number>, unexplained: [] as unknown[] };
    fc.assert(fc.property(caseArb.chain((c) => instancesArb(c).map((xs) => [c, xs] as const)), ([c, xs]) => {
      tally.cases++;
      const raw = compileSchema(rawView(c.entity, c.override));
      // validator-faithful normalization: exclusions kept as `false`, no position filter -> must agree on every instance
      const exact = compileSchema(normalized(c.entity, c.override, c.position, { exclusions: 'forbid', positions: 'off' }));
      // EMD §3.7 normalization: exclusions dropped, readOnly dropped in requests
      const emd = compileSchema(normalized(c.entity, c.override, c.position, { exclusions: 'drop', positions: 'drop' }));
      for (const x of xs) {
        tally.instances++;
        const r = raw(x) as boolean;
        if ((exact(x) as boolean) !== r) { tally.forbidDisagree++; tally.unexplained.push({ kind: 'forbid', c, x }); }
        if ((emd(x) as boolean) !== r) {
          tally.dropDisagree++;
          const why = explain(c, x);
          if (why) tally.byReason[why] = (tally.byReason[why] ?? 0) + 1;
          else tally.unexplained.push({ kind: 'drop', c, x });
        }
      }
    }), { numRuns: 300, seed: 3535 });
    measure(E, 'TC-01 cases', tally.cases);
    measure(E, 'TC-01 instances', tally.instances);
    measure(E, 'TC-01 disagreements, exclusions kept as false (forbid)', tally.forbidDisagree);
    measure(E, 'TC-01 disagreements, EMD drop normalization', tally.dropDisagree);
    measure(E, 'TC-01 disagreements by documented reason', tally.byReason);
    expect(tally.unexplained.slice(0, 3)).toEqual([]);
    note(E, `TC-01: over ${tally.instances} generated instances, the normalized schema that keeps exclusions as \`false\` agrees with the raw view on every instance; the EMD §3.7 normalization (drop \`false\` properties, drop readOnly in requests) disagrees on ${tally.dropDisagree}, all of them instances that carry an excluded field (raw rejects, bundle accepts), a readOnly field in a request, or lack a required readOnly field in a request (the bundle applies OpenAPI's rule that such a requirement holds in responses only, a standard validator on the raw view does not). EMD §10.6 ("a standard validator applied to the tree accepts and rejects exactly what the published bundle does") is false for the drop normalization on open objects; it holds if the bundle keeps excluded properties as \`false\` (or the view is closed, TC-03).`);
  });

  it('TC-E35-01b cross-check: the reference normalization against track N\'s bundle normalization', async () => {
    const strip = (v: unknown): unknown => (Array.isArray(v) ? v.map(strip) : isPlainObject(v) ? Object.fromEntries(Object.entries(v).filter(([k]) => !k.startsWith('x-apispec') && !k.startsWith('x-aspec')).map(([k, x]) => [k, strip(x)])) : v);
    const rows: Record<string, unknown> = {};
    for (const [name, files] of [['harness', entityTreeFiles()], ['cbridge-entity', Object.fromEntries((await cbridgeInference()).files)]] as const) {
      const t = await treeOfFiles(files as Record<string, string>);
      const mine = (await normalizedTreeDoc(t, { exclusions: 'drop', positions: 'drop', positionScope: 'entity', sortProperties: true, stripMarkers: true })).doc;
      for (const allof of ['merge', 'keep'] as const) {
        const n = await bundleTree(t, { allof, skipCheck: true });
        if (!n.doc) { rows[`${name} ${allof}`] = { blocked: n.findings.filter((f) => f.level === 'E').map((f) => f.rule) }; continue; }
        // track N's output is already normalized; flatten it the same way (no position filter) to compare meaning, not form
        const theirs = normalizeDoc(strip(n.doc) as Record<string, unknown>, { exclusions: 'drop', positions: 'off', sortProperties: true, stripMarkers: true }).doc;
        const g = runGate({ mode: 'preserve', before: mine, after: theirs });
        const ops = g.differences.filter((d) => d.kind === 'operation');
        const total = Object.values(theirs.paths as Record<string, Record<string, unknown>>).reduce((k, pi) => k + Object.keys(pi).filter((m) => /^(get|put|post|delete|patch)$/.test(m)).length, 0);
        rows[`${name} ${allof}`] = { operations: total, differing: ops.length, sample: ops.slice(0, 4).map((d) => `${d.key}: ${d.before?.pointer?.replace(/^.*\/content\//, '')} | ${d.after?.pointer?.replace(/^.*\/content\//, '')}`) };
      }
    }
    measure(E, 'TC-01b reference vs track N normalization', rows);
    expect(Object.keys(rows).length).toBe(4);
    note(E, `TC-01b cross-check (informational, track N's module is in progress): normalized operations of the reference semantics (this lane) against track N's bundle (views normalized): ${Object.entries(rows).map(([k, v]) => `${k}: ${JSON.stringify((v as Record<string, unknown>).differing ?? v)} differing`).join(', ')}. Differences seen: example projection in media types (E-61, expected), descriptions on embedded-view properties, and exclusions over oneOf branches (TC-E37-02 distribution rule). Details in the measurement.`);
  }, 300_000);

  it('TC-E35-02 readOnly field present in a request instance', () => {
    const entity = { type: 'object', properties: { id: { type: 'integer', minimum: 1, readOnly: true }, name: { type: 'string' } } };
    const override = { required: ['name'] };
    const raw = compileSchema(rawView(entity, override));
    const dropped = compileSchema(normalized(entity, override, 'request', { positions: 'drop' }));
    const forbidden = compileSchema(normalized(entity, override, 'request', { positions: 'forbid' }));
    const rows = [{ name: 'a', id: 5 }, { name: 'a', id: 'x' }, { name: 'a' }].map((x) => ({ instance: x, raw: raw(x), dropped: dropped(x), forbidden: forbidden(x) }));
    measure(E, 'TC-02 readOnly in request', rows);
    // raw accepts a valid readOnly value (annotation only) and rejects an invalid one
    expect(rows.map((r) => r.raw)).toEqual([true, false, true]);
    // dropped: the property is omitted from the request schema; the object is open, so any value is accepted
    expect(rows.map((r) => r.dropped)).toEqual([true, true, true]);
    // forbidden: the request schema says `id: false`; any value is rejected
    expect(rows.map((r) => r.forbidden)).toEqual([false, false, true]);
    note(E, 'TC-02 decision: the bundle omits readOnly properties from request schemas (ignore, not forbid). Raw tree and bundle then differ only for a readOnly field with an invalid value in a request (raw rejects, bundle accepts); servers ignore readOnly input, and forbidding it would break clients that echo a read model back (PUT of a GET result). EMD §3.3/§3.7 must state "omitted, not forbidden"; ME-007 already rejects a request view that requires a readOnly field.');
  });

  it('TC-E35-03 closed view with unevaluatedProperties: false', () => {
    const entity = { type: 'object', properties: { id: { type: 'integer' }, name: { type: 'string' }, secret: { type: 'string' } } };
    // kept fields restated in the closed member (EMD §3.3): only the member's own properties count as evaluated
    const closed = { required: ['id'], properties: { id: true, name: true }, unevaluatedProperties: false };
    const raw = compileSchema(rawView(entity, closed));
    const issues: MergeIssue[] = [];
    // validator-faithful normalization (closure kept)
    const n = normalized(entity, closed, 'response', { exclusions: 'forbid' }, issues);
    const norm = compileSchema(n);
    const xs = [{ id: 1 }, { id: 1, name: 'a' }, { id: 1, secret: 's' }, { id: 1, other: 2 }, { id: 'x' }, {}];
    const rawR = xs.map((x) => raw(x)), normR = xs.map((x) => norm(x));
    expect(normR).toEqual(rawR);
    expect(rawR).toEqual([true, true, false, false, false, false]);
    expect(n.additionalProperties).toBe(false);
    expect(issues).toEqual([]);
    // EMD drop normalization: the closed view publishes its kept list as an open object, like `false` exclusions
    const d = normalized(entity, closed, 'response', { exclusions: 'drop' });
    expect(Object.keys(d.properties as Obj)).toEqual(['id', 'name']);
    expect(d.additionalProperties).toBeUndefined();
    const dropR = xs.map((x) => compileSchema(d)(x));
    expect(dropR).toEqual([true, true, true, true, false, false]);
    // misplaced closure: unevaluatedProperties at the view's top level sees every entity property as evaluated
    const top = compileSchema(rawView(entity, { required: ['id'], properties: { id: true, name: true } }, { unevaluatedProperties: false }));
    const topNorm = compileSchema(normalized(entity, { required: ['id'], properties: { id: true, name: true } }, 'response', { exclusions: 'forbid' }, [], { unevaluatedProperties: false }));
    expect(xs.map((x) => top(x))).toEqual([true, true, true, false, false, false]);
    expect(xs.map((x) => topNorm(x))).toEqual(xs.map((x) => top(x)));
    measure(E, 'TC-03 closed view agreement', { raw: rawR, forbidNormalization: normR, dropNormalization: dropR });
    note(E, 'TC-03: a closed view agrees exactly with its normalized form when `unevaluatedProperties: false` sits in the override member next to the kept `properties` (the normalized schema lists the kept fields with additionalProperties: false). At the view top level (sibling of allOf) it closes over all entity fields instead, so it does not exclude anything: ME-011 should also flag a top-level `unevaluatedProperties: false` in a view. Target stack support: Ajv 2020 yes (tested); Java: networknt json-schema-validator supports 2020-12 unevaluatedProperties, Jackson/Bean Validation generators do not model it; Zod/Yup have no keyword (only `.strict()` after normalization). The normalizer publishes a closed view as its kept list: closed (additionalProperties: false) in the validator-faithful mode, open in the EMD drop mode, so converting an open view with `false` exclusions into a closed view does not change the published contract (used by E-38 TC-01).');
  });

  it('TC-E35-04 additionalProperties: false on the entity vs a view that adds a property', () => {
    const entity = { type: 'object', additionalProperties: false, properties: { id: { type: 'integer' }, scheduleId: { type: 'integer' } } };
    const view = { properties: { schedule: { type: 'object' } } };
    const raw = compileSchema(rawView(entity, view));
    const issues: MergeIssue[] = [];
    const n = normalized(entity, view, 'response', { exclusions: 'forbid' }, issues);
    const norm = compileSchema(n);
    const x = { id: 1, schedule: {} };
    expect(raw(x)).toBe(false); // the entity member rejects the embedded property: the view cannot add it
    expect(norm(x)).toBe(false); // exact normalization forbids it too (schedule: false)
    expect(issues.some((i) => i.keyword === 'closed')).toBe(true);
    // allof-merge (the render bundle's compose step) instead keeps `schedule` and the closure: it accepts the instance
    const doc = { openapi: '3.1.0', info: { title: 't', version: '1' }, paths: {}, components: { schemas: { E: entity, V: { allOf: [{ $ref: '#/components/schemas/E' }, view] } } } };
    const merged = (compose(doc as Obj, new OriginIndex()).value.components as { schemas: Obj }).schemas.V as Obj;
    const composeAccepts = compileSchema({ ...merged }) (x);
    measure(E, 'TC-04', { raw: false, exactNormalization: false, allofMergeAccepts: composeAccepts, mergeIssues: issues.map((i) => i.pointer) });
    note(E, `TC-04: \`additionalProperties: false\` on an entity makes every view addition (embedded views, ME-010 fields) unsatisfiable in the raw tree, while allof-merge ${composeAccepts ? 'silently accepts the added property (raw and render bundle disagree)' : 'rejects it'}. Decision: entities must not be closed (new ME rule, proposed ME-012: \`additionalProperties\`/\`unevaluatedProperties: false\` on an entity file is an error); closure belongs to views (TC-03).`);
  });

  it('TC-E35-05 tightening that conflicts with the entity is detected as unsatisfiable (BD-001)', () => {
    const entity = { type: 'object', properties: { priceDigits: { type: 'integer', minimum: 3, maximum: 20 } } };
    const view = { required: ['priceDigits'], properties: { priceDigits: { maximum: 2 } } };
    const n = normalized(entity, view, 'request');
    const u = unsatisfiable(n);
    expect(u).toEqual([{ pointer: '/properties/priceDigits', reason: 'minimum 3 > maximum 2' }]);
    // allof-merge merges the bounds silently (DD §6.7): the bundle's compose step does not report it by itself
    const doc = { openapi: '3.1.0', info: { title: 't', version: '1' }, paths: {}, components: { schemas: { E: entity, V: { allOf: [{ $ref: '#/components/schemas/E' }, view] } } } };
    const c = compose(doc as Obj, new OriginIndex());
    measure(E, 'TC-05', { unsatisfiable: u, composeErrors: c.errors.map((e) => e.detail) });
    // the bundle's allof-merge adapter checks merged intervals itself (DD §6.7 silent case closed by the adapter): BD-001
    expect(c.errors.map((e) => e.kind)).toEqual(['conflict']);
    // empty enum and type intersections are reported by the intersection itself
    const issues: MergeIssue[] = [];
    intersect({ type: 'string', enum: ['a'] }, { enum: ['b'] }, issues);
    intersect({ type: 'string' }, { type: 'integer' }, issues);
    expect(issues.filter((i) => i.kind === 'conflict').map((i) => i.keyword)).toEqual(['enum', 'type']);
    note(E, 'TC-05: an unsatisfiable tightening (view maximum 2 below entity minimum 3) is detected twice: by the compose adapter of the render bundle (BD-001, interval check added on top of allof-merge, which merges such bounds silently) and by the normalizer\'s `unsatisfiable()` on the normalized view (pointer /properties/priceDigits). The generator output (allOf kept) needs the same check after view normalization, because compose does not run there.');
  });

  it('TC-E35-06 nullable via type arrays: entity [string, null], view type string', () => {
    const entity = { type: 'object', properties: { note: { type: ['string', 'null'], maxLength: 10 } } };
    const view = { properties: { note: { type: 'string' } } };
    const n = normalized(entity, view, 'response');
    expect((n.properties as Obj).note).toEqual({ type: 'string', maxLength: 10 });
    const raw = compileSchema(rawView(entity, view));
    const norm = compileSchema(n);
    for (const x of [{ note: null }, { note: 'abc' }, { note: 'x'.repeat(11) }, { note: 1 }, {}]) expect(norm(x)).toBe(raw(x));
    expect(flatten({ allOf: [{ type: ['number', 'null'] }, { type: 'integer' }] })).toEqual({ type: 'integer' });
  });
});
