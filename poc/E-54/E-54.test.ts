import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { GitSandbox } from '../../test/harness/gitSandbox.ts';
import { measure, note, REPO_ROOT } from '../lib.ts';
import { resolveTicket } from '../../src/workflow/ticket.ts';
import { stampInMemory } from '../../src/workflow/prepare.ts';
import { checkChange } from '../../src/workflow/check.ts';
import { entitiesReached } from '../../src/workflow/elements.ts';
import { readRev } from '../../src/workflow/rev.ts';
import { trailersOf } from '../../src/workflow/gitops.ts';
import { changedEndpoints } from '../../src/entity/resolve.ts';
import { bundleTree } from '../../src/bundle/bundle.ts';
import { diffStates } from '../../src/change/state.ts';
import { maskedState } from '../../src/lint/rules/change.ts';
import { withEnv } from '../../test/harness/gitSandbox.ts';
import { commitFiles, edit, filesAtRev, P, prepareIn, put, treeOf, valueOf, wideFiles, withRevisions, type Files } from './wlib.ts';

const E = 'E-54';
const opIds = (stamped: { element: string }[]) => stamped.filter((s) => s.element.startsWith('operation:')).map((s) => s.element.slice('operation:'.length)).sort();
const addDescription = (f: Files, excludeInSummary = true) => {
  let x = edit(f, P.core, (v) => { v.properties.description = { type: 'string', maxLength: 512 }; return v; });
  if (excludeInSummary) x = edit(x, P.coreSummary, (v) => { v.allOf[1].properties.description = false; return v; });
  return edit(x, P.coreExamples, (v) => { v.eurusd.description = 'Euro against US dollar'; return v; });
};
const opIdOfKey = async (f: Files, keys: string[]) => {
  const t = await treeOf(f);
  const byRoute = new Map([...t.operations.values()].filter((o) => o.route?.kind === 'path').map((o) => [`${o.route!.method} ${(o.route as { path: string }).path}`, o.operationId]));
  return keys.map((k) => byRoute.get(k)!).sort();
};

describe('E-54 tickets and revision stamping', () => {
  it('TC-E54-01 ticket from branch name, --ticket wins, CC-001 without a valid ID', async () => {
    expect(resolveTicket({ branch: 'feature/LB-123-x' }).ticket).toBe('LB-123');
    expect(resolveTicket({ branch: 'LB-123' }).ticket).toBe('LB-123');
    const opt = resolveTicket({ branch: 'LB-123-x', ticket: 'LB-124' });
    expect([opt.ticket, opt.source]).toEqual(['LB-124', 'option']);
    const none = resolveTicket({ branch: 'feature/symbol-description' });
    expect(none.ticket).toBeUndefined();
    expect(none.problem).toBe('no-match');
    const bad = resolveTicket({ branch: 'feature/x', ticket: 'lb-12' });
    expect(bad.problem).toBe('pattern');
    // through the CC rules: both cases are CC-001
    const t = await treeOf(wideFiles());
    for (const tk of [none, bad]) {
      const h = await treeOf(wideFiles());
      const r = await checkChange(h, { base: t, ticket: tk }, { engine: 'none', rules: ['CC-001'] });
      expect(r.findings.map((x) => [x.rule, x.message.template])).toEqual([['CC-001', tk.problem === 'pattern' ? 'pattern' : 'no-ticket']]);
    }
    // a custom pattern (manifest change.branchPattern)
    expect(resolveTicket({ branch: 'jira/abc_77' }, { branchPattern: 'jira/(?<ticket>[a-z]+_\\d+)', ticketPattern: '^[a-z]+_\\d+$' }).ticket).toBe('abc_77');
  });

  it('TC-E54-02 one property added to an entity used by 12 endpoints through 3 views: exactly the endpoints whose resolved body changed', async () => {
    const base = await withRevisions(wideFiles(), { [P.core]: { revision: 6, changes: { '5': 'LB-88', '6': 'LB-101' } } });
    const bt = await treeOf(base);
    const reaching = bt.operationFiles().filter((o) => entitiesReached(bt, o.path).includes('CoreSymbol')).map((o) => o.operationId!).sort();
    expect(reaching.length).toBeGreaterThanOrEqual(12);
    const head = addDescription(base);
    const ht = await treeOf(head);
    const r = await stampInMemory({ target: bt, head: ht, ticket: 'LB-123' });
    const entity = r.stamped.find((s) => s.element === 'entity:CoreSymbol')!;
    expect([entity.revision, entity.ticket]).toEqual([7, 'LB-123']);
    expect(readRev(valueOf({ [P.core]: r.files.get(P.core)! }, P.core))!.changes).toEqual({ '5': 'LB-88', '6': 'LB-101', '7': 'LB-123' });
    // cross-check with the resolved bodies (foundation changedEndpoints) and track M's per-endpoint classification
    const ce = await changedEndpoints(bt, ht);
    const expected = await opIdOfKey(head, [...ce.changed, ...ce.added]);
    expect(opIds(r.stamped)).toEqual(expected);
    const summaryOps = ['getApiV1CoreSymbols', 'getApiV1CoreSymbolsRecent', 'getApiV1CoreSymbolsSearch', 'getApiV1LpsSymbols', 'postApiV1LpsSymbols'];
    for (const s of summaryOps) expect(opIds(r.stamped)).not.toContain(s);
    const { classifyEntityChange } = await import('../../src/entity/classify.ts');
    const m = await classifyEntityChange(bt, ht);
    expect(m.endpoints.map((e) => e.operationId).sort()).toEqual(expected);
    expect(m.absorbed.map((a) => a.operationId).sort()).toEqual(expect.arrayContaining(['getApiV1CoreSymbolsRecent', 'getApiV1CoreSymbolsSearch']));
    measure(E, 'tc02', { endpointsReachingEntity: reaching.length, stampedEndpoints: opIds(r.stamped).length, notStampedBecauseExcluded: summaryOps.length, usesOnlyFiles: r.usesOnly.length });
  });

  it('TC-E54-03 view only, endpoint override only, embedded related view, shared enum value: owner and every endpoint that sees it', async () => {
    const base = wideFiles();
    const bt = await treeOf(base);
    const run = async (h: Files) => { const ht = await treeOf(h); const r = await stampInMemory({ target: bt, head: ht, ticket: 'LB-200' }); const ce = await changedEndpoints(bt, ht); return { r, expected: await opIdOfKey(h, ce.changed) }; };
    // a view only: tighten name in the create view
    const v = await run(edit(base, P.coreCreate, (x) => { x.allOf[1].properties.name = { maxLength: 32 }; return x; }));
    expect(v.r.stamped.map((s) => s.element).filter((e) => !e.startsWith('operation:'))).toEqual(['entity:CoreSymbol']);
    expect(opIds(v.r.stamped)).toEqual(['postApiV1CoreSymbols', 'postApiV1CoreSymbolsClone', 'postApiV1CoreSymbolsImport']);
    expect(opIds(v.r.stamped)).toEqual(v.expected);
    // an endpoint override only
    const o = await run(edit(base, P.get, (x) => { x.responses['200'].content['application/json'].schema = { allOf: [{ $ref: '../../../../model/CoreSymbol/views/read.yaml' }, { properties: { schedule: false } }] }; return x; }));
    expect(o.r.stamped.map((s) => s.element)).toEqual(['operation:getApiV1CoreSymbol']);
    // an embedded related view: Schedule summary now exposes timezone; reaches the CoreSymbol read endpoints through read → schedule
    const e = await run(edit(base, P.scheduleSummary, (x) => { delete x.allOf[1].properties; return x; }));
    expect(e.r.stamped.map((s) => s.element).filter((x) => !x.startsWith('operation:'))).toEqual(['entity:Schedule']);
    expect(opIds(e.r.stamped)).toEqual(e.expected);
    expect(opIds(e.r.stamped)).toEqual(expect.arrayContaining(['getApiV1Schedules', 'getApiV1CoreSymbol', 'getApiV1CoreSymbolsExport']));
    // a shared enum value
    const s = await run(edit(base, P.enumGroup, (x) => { x.enum.push('indices'); return x; }));
    expect(s.r.stamped.map((x) => x.element).filter((x) => !x.startsWith('operation:'))).toEqual(['shared:shared/enums/SymbolGroupKind.yaml']);
    expect(opIds(s.r.stamped)).toEqual(s.expected);
    expect(opIds(s.r.stamped)).not.toContain('getApiV1CoreSymbols'); // the summary view excludes symbolGroup
    measure(E, 'tc03', { viewOnly: opIds(v.r.stamped).length, override: 1, embedded: opIds(e.r.stamped).length, sharedEnum: opIds(s.r.stamped).length });
  });

  it('TC-E54-04 formatting-only edit is not stamped; a description-only edit is', async () => {
    const base = wideFiles();
    const bt = await treeOf(base);
    // same value, different text: key order, quoting, a comment
    const fmt = { ...base, [P.core]: '# reformatted\ntype: object\ntitle: "Core symbol"\n' + base[P.core]!.split('\n').filter((l) => !l.startsWith('title:') && !l.startsWith('type:')).join('\n') };
    expect(fmt[P.core]).not.toBe(base[P.core]);
    const f = await stampInMemory({ target: bt, head: await treeOf(fmt), ticket: 'LB-1' });
    expect(f.stamped).toEqual([]);
    expect(f.changeSet.changed).toEqual([]);
    const d = await stampInMemory({ target: bt, head: await treeOf(edit(base, P.core, (v) => { v.properties.name.description = 'Unique per tenant'; return v; })), ticket: 'LB-1' });
    expect(d.stamped.map((s) => s.element)).toContain('entity:CoreSymbol');
    expect(opIds(d.stamped).length).toBeGreaterThan(0); // documentation is API content: endpoints that show `name` are stamped too
  });

  it('TC-E54-05 an element changed in 5 commits is stamped once', async () => {
    const base = wideFiles();
    const sb = GitSandbox.create(base);
    try {
      let cur = base;
      const commits = [];
      for (let i = 0; i < 5; i++) {
        const next = edit(cur, P.core, (v) => { v.properties.name.description = `Unique per tenant (${i})`; return v; });
        commits.push({ files: commitFiles(cur, next), message: `edit ${i}` });
        cur = next;
      }
      sb.branch('feature/LB-5-five', 'main', commits);
      const r = await prepareIn(sb, { target: 'main' });
      expect(r.status).toBe('prepared');
      const rev = readRev(valueOf({ [P.core]: sb.read(P.core) }, P.core))!;
      expect(rev).toMatchObject({ revision: 1, changes: { '1': 'LB-5' } });
      expect(r.stamped.filter((s) => s.element === 'entity:CoreSymbol').length).toBe(1);
    } finally { sb.cleanup(); }
  });

  it('TC-E54-06 prepare is idempotent, re-stamps from the current target, and ignores unrelated target moves', async () => {
    const base = await withRevisions(wideFiles(), { [P.core]: { revision: 3, changes: { '3': 'LB-90' } } });
    const sb = GitSandbox.create(base);
    try {
      const head = addDescription(base);
      sb.branch('feature/LB-123-desc', 'main', [{ files: commitFiles(base, head) }]);
      const r1 = await prepareIn(sb, { target: 'main' });
      expect(r1.status).toBe('prepared');
      const after1 = filesAtRev(sb, 'HEAD');
      const r2 = await prepareIn(sb, { target: 'main' });
      expect(r2.status).toBe('unchanged');
      expect(sb.head()).toBe(r1.commit);
      // another commit on the branch: stamps recomputed from the target (still 3 + 1), new content kept
      const more = edit(after1, P.core, (v) => { v.properties.description.maxLength = 1024; return v; });
      sb.commit({ files: commitFiles(after1, more), message: 'more' });
      const r3 = await prepareIn(sb, { target: 'main' });
      expect(r3.status).toBe('unchanged'); // the stamps the first prepare wrote are still right: nothing to re-stamp
      expect(readRev(valueOf({ x: sb.read(P.core) }, 'x'))).toMatchObject({ revision: 4, changes: { '3': 'LB-90', '4': 'LB-123' } });
      const stampsBefore = Object.fromEntries(r1.stamped.map((s) => [s.element, s.revision]));
      // the target moves on unrelated elements (LP entity and its endpoints)
      sb.checkout('main');
      const m = filesAtRev(sb, 'main');
      sb.commit({ files: commitFiles(m, edit(m, P.lp, (v) => { v.properties.name.maxLength = 128; return v; })), message: 'LB-77: lp name' });
      sb.checkout('feature/LB-123-desc');
      const r4 = await prepareIn(sb, { target: 'main' });
      expect(r4.status).toBe('prepared');
      expect(Object.fromEntries(r4.stamped.map((s) => [s.element, s.revision]))).toEqual(stampsBefore);
      // the target's LP change is part of the branch now (second parent), and LP is not stamped by LB-123
      expect(sb.git(['rev-list', '--parents', '-n', '1', 'HEAD']).stdout.trim().split(' ').length).toBe(3);
      expect(r4.stamped.some((s) => s.element === 'entity:Lp')).toBe(false);
    } finally { sb.cleanup(); }
  });

  it('TC-E54-07 new entity, new endpoint and new view get revision 1 with the ticket', async () => {
    const base = wideFiles();
    let head = put(base, 'api/model/Market/Market.yaml', { 'x-aspec-entity': { name: 'Market' }, title: 'Market', type: 'object', properties: { id: { type: 'integer', minimum: 1, readOnly: true }, name: { type: 'string', maxLength: 64 } } });
    head = put(head, 'api/model/Market/views/read.yaml', { allOf: [{ $ref: '../Market.yaml' }, { required: ['id', 'name'] }] });
    head = put(head, 'api/model/CoreSymbol/views/detail.yaml', { allOf: [{ $ref: '../CoreSymbol.yaml' }, { required: ['id', 'name', 'updatedAt'] }] });
    head = put(head, 'api/paths/v1/markets/getApiV1Markets.yaml', { 'x-aspec-route': 'GET /api/v1/markets', summary: 'List markets', tags: ['markets'], responses: { '200': { description: 'Markets', content: { 'application/json': { schema: { type: 'array', items: { $ref: '../../../model/Market/views/read.yaml' } } } } } } });
    const r = await stampInMemory({ target: await treeOf(base), head: await treeOf(head), ticket: 'LB-300' });
    const by = Object.fromEntries(r.stamped.map((s) => [s.element, [s.revision, s.ticket]]));
    expect(by['entity:Market']).toEqual([1, 'LB-300']);
    expect(by['operation:getApiV1Markets']).toEqual([1, 'LB-300']);
    expect(by['entity:CoreSymbol']).toEqual([1, 'LB-300']); // a new view is a change of its entity
    expect(readRev(valueOf({ x: r.files.get('api/paths/v1/markets/getApiV1Markets.yaml')! }, 'x'))!.uses).toEqual({ Market: 1 });
  });

  it('TC-E54-08 a deleted (deprecated) endpoint: no file to stamp, Aspec-Ticket trailer and a delta entry', async () => {
    let base = wideFiles();
    const v2 = 'api/paths/v2/core/symbols/deleteApiV2CoreSymbol.yaml';
    base = put(base, v2, { ...valueOf(base, P.del), 'x-aspec-route': 'DELETE /api/v2/core/symbols/{symbol_id}', 'x-aspec-supersedes': 'deleteApiV1CoreSymbol' });
    base = edit(base, v2, (v) => { v.responses['404'].content['application/json'].schema.$ref = '../../../../shared/errors/CpError.yaml'; return v; });
    base = edit(base, P.del, (v) => ({ ...v, deprecated: true, 'x-aspec-superseded-by': 'deleteApiV2CoreSymbol' }));
    const sb = GitSandbox.create(base);
    try {
      const head = { ...base };
      delete head[P.del];
      sb.branch('feature/LB-400-remove-v1-delete', 'main', [{ files: commitFiles(base, head) }]);
      const r = await prepareIn(sb, { target: 'main' });
      expect(r.findings).toEqual([]);
      expect(r.status).toBe('prepared');
      expect(r.stamped).toEqual([]); // nothing left to stamp; the successor did not change
      const tr = await withEnv(sb.env, () => trailersOf(sb.dir, 'HEAD'));
      expect(tr['Aspec-Ticket']).toBe('LB-400');
      const delta = diffStates(maskedState(await treeOf(base)), maskedState(await treeOf(head)));
      expect(delta).toEqual([expect.objectContaining({ file: 'paths/v1/core/symbols/deleteApiV1CoreSymbol.yaml', path: '', op: 'remove' })]);
      // without deprecation the removal is CC-006
      const sb2 = GitSandbox.create(wideFiles());
      try {
        const h2 = { ...wideFiles() };
        delete h2[P.del];
        sb2.branch('feature/LB-401-remove', 'main', [{ files: commitFiles(wideFiles(), h2) }]);
        const r2 = await prepareIn(sb2, { target: 'main' });
        expect(r2.status).toBe('refused');
        expect(r2.findings.map((x) => [x.rule, x.message.template])).toEqual([['CC-006', 'removal']]);
      } finally { sb2.cleanup(); }
    } finally { sb.cleanup(); }
  });

  it('TC-E54-09 x-aspec-rev.uses matches the entity revisions each operation resolves through, embedded views included', async () => {
    const base = await withRevisions(wideFiles(), { [P.core]: { revision: 4, changes: { '4': 'LB-1' } }, [P.schedule]: { revision: 2, changes: { '2': 'LB-2' } }, [P.lpSymbol]: { revision: 9, changes: { '9': 'LB-3' } } });
    const head = addDescription(base);
    const r = await stampInMemory({ target: await treeOf(base), head: await treeOf(head), ticket: 'LB-500' });
    const uses = (p: string) => readRev(valueOf({ x: r.files.get(p) ?? base[p]! }, 'x'))?.uses;
    expect(uses(P.get)).toEqual({ CoreSymbol: 5, Schedule: 2 }); // read view embeds Schedule/summary
    expect(uses(P.lpSymbols)).toEqual({ CoreSymbol: 5, LpSymbol: 9 }); // LpSymbol read embeds CoreSymbol/summary
    expect(uses(P.schedules)).toEqual({ Schedule: 2 });
    expect(uses(P.del)).toBeUndefined();
    // the CC rule agrees
    const after = { ...head };
    for (const [p, t] of r.files) after[p] = t;
    const at = await treeOf(after);
    const c = await checkChange(at, { base: await treeOf(base), ticket: { ticket: 'LB-500', source: 'option' } }, { engine: 'none', rules: ['CC-005', 'CC-002', 'CC-003', 'CC-004'] });
    expect(c.findings).toEqual([]);
  });

  it('TC-E54-10 bundle: x-aspec-rev in the generator output, absent from the render output, never in tags', async () => {
    const base = await withRevisions(wideFiles(), { [P.core]: { revision: 7, changes: { '7': 'LB-123' } } });
    const t = await treeOf(base);
    const gen = await bundleTree(t, { allof: 'keep', skipCheck: true });
    const ren = await bundleTree(t, { allof: 'merge', skipCheck: true, stripExtensions: ['x-aspec-rev'] });
    expect(gen.text).toContain('x-aspec-rev');
    expect(ren.text).not.toContain('x-aspec-rev');
    const tags = new Set<string>();
    const walk = (v: unknown, k?: string) => { if (Array.isArray(v)) { if (k === 'tags') for (const x of v) tags.add(typeof x === 'string' ? x : (x as { name: string }).name); v.forEach((x) => walk(x)); } else if (v && typeof v === 'object') for (const [kk, x] of Object.entries(v)) walk(x, kk); };
    walk(gen.doc);
    expect([...tags].some((x) => /^[A-Z]+-\d+$/.test(x))).toBe(false);
    const renderDefault = await bundleTree(t, { allof: 'merge', skipCheck: true });
    note(E, `TC-E54-10: the render output keeps x-aspec-rev unless bundle.stripExtensions lists it (${renderDefault.text.includes('x-aspec-rev') ? 'kept by default' : 'stripped by default'}); EMD §13.1 wants it stripped by default unless bundle.keepRevisions: the bundle (track N) should add x-aspec-rev to its render-output strip list.`);
  });

  it('TC-E54-11 changes history after 50 revisions; historyLimit 10 trims deterministically', async () => {
    let files = wideFiles();
    const limited: Files[] = [];
    let lim = wideFiles();
    for (let i = 1; i <= 50; i++) {
      const prev = await treeOf(files);
      const next = edit(files, P.core, (v) => { v.properties.name.description = `rev ${i}`; return v; });
      const r = await stampInMemory({ target: prev, head: await treeOf(next), ticket: `LB-${1000 + i}`, config: { stampEndpoints: 'own-only' } });
      files = { ...next, [P.core]: r.files.get(P.core)! };
      const prevL = await treeOf(lim);
      const nextL = edit(lim, P.core, (v) => { v.properties.name.description = `rev ${i}`; return v; });
      const rl = await stampInMemory({ target: prevL, head: await treeOf(nextL), ticket: `LB-${1000 + i}`, config: { stampEndpoints: 'own-only', historyLimit: 10 } });
      lim = { ...nextL, [P.core]: rl.files.get(P.core)! };
      if (i === 50) limited.push(lim);
    }
    const full = readRev(valueOf(files, P.core))!;
    expect(full.revision).toBe(50);
    expect(Object.keys(full.changes).length).toBe(50);
    const cut = readRev(valueOf(limited[0]!, P.core))!;
    expect(cut.revision).toBe(50);
    expect(Object.keys(cut.changes)).toEqual(['41', '42', '43', '44', '45', '46', '47', '48', '49', '50']);
    expect(cut.changes['50']).toBe('LB-1050');
    measure(E, 'historyBytes', { full: files[P.core]!.length - wideFiles()[P.core]!.length, limit10: limited[0]![P.core]!.length - wideFiles()[P.core]!.length });
  }, 600_000);

  it('TC-E54-12 stamp noise: files and lines changed by stamps vs the content change', async () => {
    const fixture = join(REPO_ROOT, 'test/fixtures/cbridge-entity');
    const h4 = existsSync(fixture) && readdirSync(fixture).length > 0;
    const base = await withRevisions(wideFiles(), { [P.core]: { revision: 6, changes: { '6': 'LB-101' } }, [P.schedule]: { revision: 2, changes: { '2': 'LB-90' } } });
    const variants: Record<string, object> = {
      'stamp-resolved+uses-every-op (EMD default)': {},
      'stamp-resolved+uses-stamped-ops': { usesIn: 'stamped-operations' },
      'stamp-entity-only (§13.10 item 3)': { stampEndpoints: 'own-only', usesIn: 'stamped-operations' },
    };
    const out: Record<string, unknown> = {};
    for (const [name, config] of Object.entries(variants)) {
      const sb = GitSandbox.create(base);
      try {
        const head = addDescription(base, false); // the field reaches every view that does not exclude it
        sb.branch('feature/LB-123-desc', 'main', [{ files: commitFiles(base, head) }]);
        const content = sb.head();
        const r = await prepareIn(sb, { target: 'main', config });
        expect(r.status).toBe('prepared');
        const num = (a: string, b: string) => sb.git(['diff', '--numstat', a, b]).stdout.split('\n').filter(Boolean).map((l) => l.split('\t')).map(([ad, rm]) => Number(ad) + Number(rm));
        const c = num('main', content);
        const s = num(content, 'HEAD');
        out[name] = { contentFiles: c.length, contentLines: c.reduce((x, y) => x + y, 0), stampFiles: s.length, stampLines: s.reduce((x, y) => x + y, 0), stampedElements: r.stamped.length, usesOnlyFiles: r.usesOnly.length };
      } finally { sb.cleanup(); }
    }
    const h4out: Record<string, unknown> = {};
    if (h4) {
      // H4: the cBridge entity tree; one optional field added to the entity that reaches the most endpoints
      const { FsStore } = await import('../../src/store/store.ts');
      const { loadTree } = await import('../../src/layout/tree.ts');
      const { entityImpact } = await import('../../src/review/entity.ts');
      const { entityIndex } = await import('../../src/entity/model.ts');
      const st = new FsStore(join(fixture, 'entity'));
      const files: Files = {};
      for (const p of await st.list('')) files[p] = Buffer.from((await st.read(p))!).toString('utf8');
      const t = await loadTree(st);
      const hot = [...entityIndex(t).entities.values()].map((e) => ({ e, n: entityImpact(t, e.file).operations.length })).sort((a, b) => b.n - a.n)[0]!;
      for (const [name, config] of Object.entries(variants)) {
        const sb = GitSandbox.create(files);
        try {
          sb.branch('feature/LB-123-note', 'main', [{ files: commitFiles(files, edit(files, hot.e.file, (v) => { v.properties.reviewNote = { type: 'string', maxLength: 64 }; return v; })) }]);
          const content = sb.head();
          const r = await prepareIn(sb, { target: 'main', config, validate: false });
          const num = (a: string, b: string) => sb.git(['diff', '--numstat', a, b]).stdout.split('\n').filter(Boolean).map((l) => l.split('\t')).map(([ad, rm]) => Number(ad) + Number(rm));
          const c = num('main', content), sx = num(content, 'HEAD');
          h4out[name] = { entity: hot.e.name, reached: hot.n, status: r.status, contentFiles: c.length, contentLines: c.reduce((x, y) => x + y, 0), stampFiles: sx.length, stampLines: sx.reduce((x, y) => x + y, 0), stampedElements: r.stamped.length };
        } finally { sb.cleanup(); }
      }
    }
    measure(E, 'stampNoise', { tree: 'wide harness tree', variants: out, h4: h4 ? h4out : 'H4 cBridge entity fixture not available' });
    if (h4) note(E, `TC-E54-12 on H4 (cBridge entity tree): ${JSON.stringify(h4out)}.`);
    const d = out['stamp-resolved+uses-every-op (EMD default)'] as { contentFiles: number; stampFiles: number; contentLines: number; stampLines: number };
    const e = out['stamp-entity-only (§13.10 item 3)'] as { stampFiles: number; stampLines: number };
    note(E, `TC-E54-12 stamp noise (one optional field added to CoreSymbol, reaching every open view): content ${d.contentFiles} files/${d.contentLines} lines; stamps ${d.stampFiles} files/${d.stampLines} lines with the EMD default (every endpoint whose resolved body changed, uses in every operation) vs ${e.stampFiles} files/${e.stampLines} lines when only entities and own files are stamped. Input to EMD §13.10 item 3: per-endpoint stamps multiply the files an entity MR touches by about ${Math.round(d.stampFiles / Math.max(1, e.stampFiles))}x; review (E-42) collapses them, but every touched operation file is a potential rebase clash (E-62).`);
    expect(d.stampFiles).toBeGreaterThan(e.stampFiles);
  }, 1_200_000);
});
