import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
const d = parse(readFileSync('data/cBridge-client.openapi.yaml', 'utf8'));
const M = ['get','put','post','delete','options','head','patch','trace'];
const pascal = (s) => s.split(/[^A-Za-z0-9]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join('');
const singular = (w) => /ies$/i.test(w) ? w.slice(0, -3) + 'y' : /(ss|us|is)$/i.test(w) ? w : /s$/i.test(w) ? w.slice(0, -1) : w;
function gen(method, path) {
  const segs = path.split('/').filter(Boolean);
  const out = [];
  segs.forEach((s, i) => { if (/^\{.*\}$/.test(s)) return; const next = segs[i + 1]; out.push(pascal(next && /^\{.*\}$/.test(next) ? singular(s) : s)); });
  return method + out.join('');
}
const folder = (path) => path.split('/').filter((s) => s && !/^\{.*\}$/.test(s)).join('/');
const ids = new Map(); const folders = new Map(); const rows = [];
for (const [p, pi] of Object.entries(d.paths)) for (const m of M) { const op = pi[m]; if (!op) continue; const g = gen(m, p); rows.push([m.toUpperCase(), p, op.operationId ?? '', g]); ids.set(g, [...(ids.get(g) ?? []), `${m.toUpperCase()} ${p}`]); const f = folder(p); folders.set(f, (folders.get(f) ?? 0) + 1); }
for (const t of [['delete','/api/v1/core/symbols/{symbol_id}'],['get','/api/v1/profiles/order-lifetime/export'],['post','/api/v1/external-reporting/servers/{server_id}/reports/{report_id}/accounts'],['post','/api/v1/markups/{profile_id}/import']]) console.log('check', t.join(' '), '->', gen(...t));
const coll = [...ids].filter(([, v]) => v.length > 1);
console.log('operations', rows.length, 'distinct generated', ids.size, 'collisions', coll.length);
for (const [k, v] of coll) console.log('  COLLISION', k, v.join(' | '));
const sz = [...folders.values()].sort((a, b) => b - a);
console.log('folders', folders.size, 'ops per folder max', sz[0], 'median', sz[Math.floor(sz.length / 2)], 'single-op folders', sz.filter((x) => x === 1).length);
console.log('deepest folder', [...folders.keys()].sort((a, b) => b.split('/').length - a.split('/').length)[0]);
const w = rows.map((r) => r[3]).filter((x) => /(atus|ss)$/.test(x) || /Statu[A-Z]|Addres[A-Z]/.test(x));
console.log('singularization suspects', w.slice(0, 8));
console.log('sample', rows.slice(0, 12).map((r) => `${r[0]} ${r[1]} -> ${r[3]}`).join('\n'));
