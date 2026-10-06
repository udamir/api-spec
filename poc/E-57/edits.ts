/** Random API edits on the entity fixture (E-57 property test, E-58/E-62 ticket mixes). */
import { posix } from 'node:path';
import { cloneState, type TreeState } from '../../src/change/state.ts';
import { moveRefs, operationsOf, versionEndpoint, forkEntity } from '../../src/entity/version.ts';
import { executeIntent } from '../../src/change/delta.ts';
import { editInPlace, F } from '../E-56/fixture.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const pick = <T>(r: () => number, xs: T[]): T => xs[Math.floor(r() * xs.length)]!;

export const EDIT_KINDS = [
  'add-field', 'remove-field', 'field-keyword', 'view-require', 'view-tighten', 'add-param', 'rename-param', 'remove-param', 'add-response',
  'op-description', 'example-record', 'example-change', 'new-endpoint', 'delete-endpoint', 'enum-value', 'reorder-properties', 'version', 'fork',
  'rename-entity', 'move-endpoint', 'shared-error', 'local-example',
] as const;
export type EditKind = typeof EDIT_KINDS[number];

/** Apply one random edit of `kind` (in place); returns a short description. */
export async function applyEdit(s: TreeState, kind: EditKind, r: () => number, tag: string): Promise<string> {
  const entities = [...s.files.keys()].filter((k) => s.files.get(k)!.kind === 'entity' && !k.includes('/v'));
  const ent = pick(r, entities.sort());
  const entDir = posix.dirname(ent);
  const views = [...s.files.keys()].filter((k) => k.startsWith(`${entDir}/views/`)).sort();
  const ops = [...operationsOf(s).values()].sort((a, b) => (a.key < b.key ? -1 : 1));
  const op = pick(r, ops);
  const fields = Object.keys((s.files.get(ent)!.value as Any).properties ?? {});
  switch (kind) {
    case 'add-field': editInPlace(s, ent, (v) => { v.properties[`f${tag}`] = { type: 'string', maxLength: 16 + Math.floor(r() * 100) }; }); return `${ent} +f${tag}`;
    case 'remove-field': {
      const f = pick(r, fields.filter((x) => x !== 'id'));
      if (!f) return 'noop';
      editInPlace(s, ent, (v) => { delete v.properties[f]; });
      for (const vf of views) editInPlace(s, vf, (v) => { const o = v.allOf?.[1]; if (!o) return; if (Array.isArray(o.required)) { o.required = o.required.filter((x: string) => x !== f); if (!o.required.length) delete o.required; } if (o.properties && f in o.properties) delete o.properties[f]; if (o.properties && !Object.keys(o.properties).length) delete o.properties; });
      return `${ent} -${f}`;
    }
    case 'field-keyword': { const f = pick(r, fields); editInPlace(s, ent, (v) => { const p = v.properties[f]; if (p && typeof p === 'object' && !p.$ref) p.description = `d${tag}`; }); return `${ent} ${f} description`; }
    case 'view-require': {
      const vf = pick(r, views); const f = pick(r, fields);
      if (!vf) return 'noop';
      editInPlace(s, vf, (v) => { const o = v.allOf[1] ?? (v.allOf[1] = {}); if (o.properties?.[f] === false) return; o.required = [...new Set([...(o.required ?? []), f])]; });
      return `${vf} require ${f}`;
    }
    case 'view-tighten': {
      const vf = pick(r, views);
      const f = pick(r, fields.filter((x) => { const p = (s.files.get(ent)!.value as Any).properties[x]; return typeof p?.maxLength === 'number'; }));
      if (!vf || !f) return 'noop';
      editInPlace(s, vf, (v) => { const o = v.allOf[1] ?? (v.allOf[1] = {}); o.properties ??= {}; if (o.properties[f] === false) return; o.properties[f] = { ...(o.properties[f] ?? {}), maxLength: 8 + Math.floor(r() * 8) }; });
      return `${vf} tighten ${f}`;
    }
    case 'add-param': editInPlace(s, op.file, (v) => { v.parameters = [...(v.parameters ?? []), { name: `q${tag}`, in: 'query', schema: { type: 'string' } }]; }); return `${op.key} +q${tag}`;
    case 'rename-param': editInPlace(s, op.file, (v) => { const q = (v.parameters ?? []).find((p: Any) => p.in === 'query'); if (q) q.name = `${q.name}X${tag}`; }); return `${op.key} rename param`;
    case 'remove-param': editInPlace(s, op.file, (v) => { const i = (v.parameters ?? []).findIndex((p: Any) => p.in === 'query'); if (i >= 0) v.parameters.splice(i, 1); if (v.parameters && !v.parameters.length) delete v.parameters; }); return `${op.key} -param`;
    case 'add-response': editInPlace(s, op.file, (v) => { v.responses[String(400 + Math.floor(r() * 30))] = { description: `e${tag}` }; }); return `${op.key} +response`;
    case 'op-description': editInPlace(s, op.file, (v) => { v.description = `desc ${tag}`; }); return `${op.key} description`;
    case 'example-record': editInPlace(s, F.examples, (v) => { v[`rec${tag}`] = { id: 100 + Number(tag.replace(/\D/g, '') || 0), name: `N${tag}` }; }); return 'example record';
    case 'example-change': editInPlace(s, F.examples, (v) => { const k = Object.keys(v)[0]; if (k) v[k] = { ...v[k], name: `X${tag}` }; }); return 'example change';
    case 'new-endpoint': editInPlace(s, `paths/v1/extra/n${tag}/getApiV1ExtraN${tag}.yaml`, () => ({ 'x-aspec-route': `GET /api/v1/extra/n${tag}`, responses: { '200': { description: 'ok' } } })); return 'new endpoint';
    case 'delete-endpoint': { const victims = ops.filter((o) => !o.file.includes('/v2/')); const d = pick(r, victims); s.files.delete(d.file); return `delete ${d.key}`; }
    case 'enum-value': editInPlace(s, F.groupEnum, (v) => { v.enum = [...v.enum, `k${tag}`]; }); return 'enum value';
    case 'shared-error': editInPlace(s, 'shared/errors/CpError.yaml', (v) => { v.properties[`p${tag}`] = { type: 'string' }; }); return 'shared error';
    case 'reorder-properties': { const f = fields.at(-1); if (!f) return 'noop'; editInPlace(s, ent, (v) => { const p = v.properties; v.properties = { [f]: p[f], ...p }; }); return `${ent} reorder`; }
    case 'local-example': editInPlace(s, `${posix.dirname(op.file)}/_examples/${op.operationId}.yaml`, (v) => ({ ...(v ?? {}), [`x${tag}`]: { value: { tag } } })); return 'local example file';
    case 'version': {
      const cand = ops.filter((o) => o.route.kind === 'path' && /\/v1\//.test(o.route.path) && !(s.files.get(o.file)!.value as Any)['x-aspec-superseded-by']);
      if (!cand.length) return 'noop';
      const o = pick(r, cand);
      const res = await versionEndpoint(s, o.key, {});
      if (!res.ok) return 'noop';
      s.files = res.state.files;
      editInPlace(s, res.endpoints[0]!.file, (v) => { v.summary = `v2 ${tag}`; });
      return `version ${o.key}`;
    }
    case 'fork': {
      const e = posix.basename(entDir);
      if (s.files.has(`model/v2/${e}/${e}.yaml`)) return 'noop';
      forkEntity(s, ent, { version: 2 });
      editInPlace(s, `model/v2/${e}/${e}.yaml`, (v) => { v.title = `${e} v2 ${tag}`; });
      return `fork ${e}`;
    }
    case 'rename-entity': {
      const e = posix.basename(entDir);
      if ([...s.files.keys()].some((k) => k.startsWith(`model/v`) && k.includes(`/${e}/`))) return 'noop';
      const to = `${e}R${tag.replace(/\W/g, '')}`;
      const res = await executeIntent(s, { id: '', element: '', op: 'rename', kind: 'entity', from: e, to });
      return res.ok ? `rename ${e} → ${to}` : 'noop';
    }
    case 'move-endpoint': {
      const o = op;
      if (o.route.kind !== 'path') return 'noop';
      const newPath = `${o.route.path}/moved${tag}`;
      const newFile = `${posix.dirname(o.file)}/moved${tag}/${o.operationId}.yaml`;
      if (s.files.has(newFile)) return 'noop';
      const v = moveRefs(s.files.get(o.file)!.value, o.file, newFile) as Any;
      v['x-aspec-route'] = `${o.route.method} ${newPath}`;
      s.files.delete(o.file);
      editInPlace(s, newFile, () => v);
      return `move ${o.key}`;
    }
  }
}

/** A copy of `s` with `n` random edits. */
export async function randomEdits(s: TreeState, r: () => number, n: number, kinds: readonly EditKind[] = EDIT_KINDS, tag = 't'): Promise<{ state: TreeState; log: string[] }> {
  const c = cloneState(s);
  const log: string[] = [];
  for (let i = 0; i < n; i++) log.push(await applyEdit(c, pick(r, [...kinds]), r, `${tag}${i}`));
  return { state: c, log };
}
