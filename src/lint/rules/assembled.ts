/** Rules on the assembled document: GR-008 (route integrity) and the engine-mapped OA-001 / OA-002 (with the callback supplement). */
import { isPlainObject, pointerOf } from '../../util/canon.ts';
import { HTTP_METHODS } from '../../oas/tables.ts';
import type { Finding } from '../../report/types.ts';
import type { RuleContext, RuleDefinition } from '../registry.ts';
import { mapPointer } from '../lintDoc.ts';
import { publicIdOf } from '../engines/ruleMap.ts';
import { mk } from './util.ts';

export const ENGINE_DEPS = ['IN-001', 'IN-002', 'IN-003', 'IN-004', 'RF-001', 'RF-002', 'TR-002', 'TR-005', 'TR-006'];

function located(ctx: RuleContext, pointer: string): { file?: string; pointer?: string; range?: import('../../yaml/parse.ts').Range } {
  const m = mapPointer(ctx.tree, ctx.lintDoc(), pointer);
  return m.file ? { file: m.file, pointer: m.pointer ?? '', ...(m.range ? { range: m.range } : {}) } : {};
}

export const GR_008: RuleDefinition = {
  id: 'GR-008', version: 1, family: 'GR', title: 'route-integrity', stage: 'assembled', level: 'E', configurable: false, disableable: false,
  dependsOn: ENGINE_DEPS, cacheScope: 'document',
  evaluate(ctx) {
    const out: Finding[] = [];
    const doc = ctx.lintDoc().doc;
    const paths = isPlainObject(doc.paths) ? doc.paths : {};
    const seen = new Map<string, string>();
    for (const p of Object.keys(paths).sort()) {
      const item = paths[p];
      if (!isPlainObject(item)) continue;
      for (const m of HTTP_METHODS) {
        if (!isPlainObject(item[m])) continue;
        const key = `${m} ${p.replace(/\{[^}]*\}/g, '{}')}`;
        const ptr = pointerOf(['paths', p, m]);
        const prev = seen.get(key);
        if (prev) {
          const other = located(ctx, prev);
          out.push(mk(ctx.tree, { rule: 'GR-008', level: 'E', ...located(ctx, ptr), identityPath: key, template: 'route-integrity', actual: key, related: other.file ? [{ ...other, role: 'first-definition' }] : undefined, action: 'Give each operation its own route.' }));
        } else seen.set(key, ptr);
      }
    }
    return out;
  },
};

async function engineFindings(ctx: RuleContext, id: string): Promise<Finding[]> {
  const run = await ctx.engine();
  if (!run) { ctx.unsupported('lint engine disabled (--engine none)'); return []; }
  const out: Finding[] = [];
  for (const ef of run.findings) {
    if (publicIdOf(run.engine, ef.code)?.id !== id) continue;
    const ptr = pointerOf(ef.path);
    const loc = located(ctx, ptr);
    out.push(mk(ctx.tree, {
      rule: id, level: 'E', ...loc, identityPath: loc.file ? undefined : ptr, template: 'engine', vars: { code: ef.code }, nativeCode: ef.code,
      actual: { engineMessage: ef.message, assembledPointer: ptr }, action: 'Correct the node so that it is valid OpenAPI 3.1.',
    }));
  }
  return out;
}

export const OA_001: RuleDefinition = {
  id: 'OA-001', version: 1, family: 'OA', title: 'structure', stage: 'engine', level: 'E', configurable: false, disableable: false, mandatory: true,
  dependsOn: ENGINE_DEPS, cacheScope: 'document',
  evaluate: (ctx) => engineFindings(ctx, 'OA-001'),
};

/** Every operation of the assembled document, including webhooks and callback operations (OA-002 supplement). */
export function operationIdSites(doc: Record<string, unknown>): { pointer: string; operationId?: string; callback: boolean }[] {
  const out: { pointer: string; operationId?: string; callback: boolean }[] = [];
  const pathItems = (container: unknown, base: (string | number)[], callback: boolean) => {
    if (!isPlainObject(container)) return;
    for (const [p, item] of Object.entries(container)) {
      if (!isPlainObject(item)) continue;
      for (const m of HTTP_METHODS) {
        const op = item[m];
        if (!isPlainObject(op)) continue;
        const ptr = [...base, p, m];
        out.push({ pointer: pointerOf(ptr), ...(typeof op.operationId === 'string' ? { operationId: op.operationId } : {}), callback });
        if (isPlainObject(op.callbacks)) for (const [cn, cb] of Object.entries(op.callbacks)) pathItems(cb, [...ptr, 'callbacks', cn], true);
      }
    }
  };
  pathItems(doc.paths, ['paths'], false);
  pathItems(doc.webhooks, ['webhooks'], false);
  return out;
}

export const OA_002: RuleDefinition = {
  id: 'OA-002', version: 1, family: 'OA', title: 'operation-id', stage: 'engine', level: 'E', configurable: false, disableable: false,
  dependsOn: ENGINE_DEPS, cacheScope: 'document',
  async evaluate(ctx) {
    const engine = await engineFindings(ctx, 'OA-002');
    // custom supplement: callbacks and webhooks take part in uniqueness (reference §6: "including callbacks")
    const sites = operationIdSites(ctx.lintDoc().doc);
    const custom: Finding[] = [];
    const byId = new Map<string, typeof sites>();
    for (const s of sites) {
      if (s.operationId === undefined) {
        if (s.callback) custom.push(mk(ctx.tree, { rule: 'OA-002', level: 'E', ...located(ctx, s.pointer), template: 'operation-id-missing', action: 'Give the callback operation an operationId that is unique in the API.' }));
        continue;
      }
      byId.set(s.operationId, [...(byId.get(s.operationId) ?? []), s]);
    }
    for (const [id, all] of byId) {
      if (all.length < 2) continue;
      // the top-level operation's operationId is its folder name: report the callback (or later) duplicates
      const ss = [...all].sort((a, b) => Number(a.callback) - Number(b.callback) || (a.pointer < b.pointer ? -1 : 1));
      for (const s of ss.slice(1)) {
        const loc = located(ctx, `${s.pointer}/operationId`);
        const first = located(ctx, `${ss[0]!.pointer}/operationId`);
        custom.push(mk(ctx.tree, {
          rule: 'OA-002', level: 'E', ...loc, template: 'operation-id-duplicate', actual: id,
          related: first.file ? [{ ...first, role: 'first-definition' }] : undefined, action: 'Rename one of the operations (move --name for a folder, edit the callback operationId otherwise).',
        }));
      }
    }
    // one finding per tree location: prefer the custom finding (it names the duplicate), keep engine-only ones
    // engines point at the operation or at its operationId: the same site when one pointer contains the other
    const same = (a: Finding, b: Finding) => a.location.file === b.location.file && a.location.file !== undefined
      && ((a.location.pointer ?? '').startsWith(b.location.pointer ?? '') || (b.location.pointer ?? '').startsWith(a.location.pointer ?? ''));
    // uniqueness is checked exhaustively by the supplement (paths, webhooks, callbacks), so engine uniqueness findings are
    // redundant; Redocly also locates them at `<operation>/<operationId value>`, which is not a node of the file
    return [...custom, ...engine.filter((f) => f.nativeCode !== 'operation-operationId-unique' && !custom.some((c) => same(c, f)))];
  },
};

export const ASSEMBLED_RULES: RuleDefinition[] = [GR_008, OA_001, OA_002];
