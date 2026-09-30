import { FsStore } from '../../../src/store/store.ts';
import { loadTree } from '../../../src/layout/tree.ts';
import { buildGraph } from '../../../src/graph/graph.ts';
const t = await loadTree(new FsStore('/tmp/cb/tree'), {});
const g = buildGraph(t);
const kinds = new Set(['schema-ref', 'discriminator-mapping'] as const);
const rows: { op: string; opBytes: number; schemas: number; schemaBytes: number; exBytes: number; depth: number }[] = [];
for (const op of t.operations.values()) {
  if (!op.file) continue;
  const f = t.file(op.file)!;
  const direct = g.targets(op.file, kinds as never);
  const clo = g.closure(direct, kinds as never);
  let sb = 0; for (const p of clo) sb += t.file(p)?.bytes.length ?? 0;
  let eb = 0; for (const p of op.examples.values()) eb += t.file(p)?.bytes.length ?? 0;
  // depth: longest schema-ref chain (BFS levels)
  let depth = 0, frontier = new Set(direct), seen = new Set<string>();
  while (frontier.size) { depth++; const nx = new Set<string>(); for (const p of frontier) { seen.add(p); for (const q of g.targets(p, kinds as never)) if (!seen.has(q)) nx.add(q); } frontier = nx; }
  rows.push({ op: op.operationId, opBytes: f.bytes.length, schemas: clo.size, schemaBytes: sb, exBytes: eb, depth });
}
const q = (a: number[], p: number) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
for (const k of ['opBytes', 'schemas', 'schemaBytes', 'exBytes', 'depth'] as const) { const a = rows.map((r) => r[k]); console.log(k, { median: q(a, 0.5), p95: q(a, 0.95), max: Math.max(...a) }); }
const big = rows.sort((a, b) => b.opBytes + b.schemaBytes + b.exBytes - (a.opBytes + a.schemaBytes + a.exBytes)).slice(0, 3);
console.log('largest operations', big);
const total = rows.reduce((s, r) => s + r.opBytes + r.schemaBytes + r.exBytes, 0);
console.log('sum per-op closures (bytes)', total, 'tree bytes', [...t.files.values()].reduce((s, f) => s + f.bytes.length, 0));
