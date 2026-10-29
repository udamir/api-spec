/**
 * Model documentation (EMD §6, POC E-46 TC-03): one Markdown page per entity with its fields, views (what each
 * includes, excludes and tightens), revision history (`x-aspec-rev`), relations as a Mermaid ER diagram
 * (`x-aspec-relation`) and the endpoints that use it, plus an index page with the whole ER diagram.
 */
import { codePointCompare, isPlainObject } from '../util/canon.ts';
import { HTTP_METHODS } from '../oas/tables.ts';
import { entityIndex } from '../entity/model.ts';
import type { Tree } from '../layout/tree.ts';
import type { NormalizedComponent } from '../entity/normalize.ts';

type Obj = Record<string, unknown>;
const CS = '#/components/schemas/';

/** Operations that reach each component (through references), `METHOD path`, from a bundled document. */
export function usedBy(doc: Obj): Map<string, string[]> {
  const schemas = (isPlainObject(doc.components) && isPlainObject((doc.components as Obj).schemas) ? (doc.components as Obj).schemas : {}) as Obj;
  const out = new Map<string, Set<string>>();
  const paths = isPlainObject(doc.paths) ? doc.paths as Obj : {};
  for (const p of Object.keys(paths)) {
    const item = paths[p];
    if (!isPlainObject(item)) continue;
    for (const m of HTTP_METHODS) {
      if (!isPlainObject(item[m])) continue;
      const key = `${m.toUpperCase()} ${p}`;
      const seen = new Set<string>();
      const stack: unknown[] = [item[m]];
      while (stack.length) {
        const x = stack.pop();
        if (Array.isArray(x)) { stack.push(...x); continue; }
        if (!isPlainObject(x)) continue;
        for (const [k, y] of Object.entries(x)) {
          if (k === '$ref' && typeof y === 'string' && y.startsWith(CS)) { const n = decodeURIComponent(y.slice(CS.length)); if (!seen.has(n)) { seen.add(n); stack.push(schemas[n]); } } else stack.push(y);
        }
      }
      for (const n of seen) (out.get(n) ?? out.set(n, new Set()).get(n)!).add(key);
    }
  }
  return new Map([...out].map(([k, v]) => [k, [...v].sort(codePointCompare)]));
}

export function modelDocs(tree: Tree, doc: Obj, views: Map<string, NormalizedComponent>): Record<string, string> {
  const idx = entityIndex(tree);
  const uses = usedBy(doc);
  const files: Record<string, string> = {};
  const er: string[] = ['erDiagram'];
  const entities = [...idx.entities.values()].sort((a, b) => codePointCompare(a.name, b.name));
  for (const e of entities) for (const [f, rel] of Object.entries(e.relations).sort((a, b) => codePointCompare(a[0], b[0]))) er.push(`    ${rel} ||--o{ ${e.name} : "${f}"`);
  for (const e of entities) {
    const v = tree.file(e.file)?.value as Obj | undefined;
    const lines: string[] = [`# ${e.name}`, ''];
    if (v && typeof v.title === 'string') lines.push(String(v.title), '');
    lines.push('## Fields', '', '| Field | Type | Notes |', '| --- | --- | --- |');
    for (const [k, s] of Object.entries(e.fields)) {
      const so = isPlainObject(s) ? s : {};
      const type = typeof so.$ref === 'string' ? `\`${String(so.$ref).split('/').pop()!.replace(/\.yaml$/, '')}\`` : String(so.type ?? '');
      const notes = [so.readOnly ? 'read-only' : '', so.writeOnly ? 'write-only' : '', e.relations[k] ? `→ [${e.relations[k]}](${e.relations[k]}.md)` : '', typeof so.description === 'string' ? so.description : ''].filter(Boolean).join('; ');
      lines.push(`| \`${k}\` | ${type} | ${notes} |`);
    }
    lines.push('', '## Views', '');
    const comps = [...views.values()].filter((c) => c.annotation.entity === e.name && c.kind !== 'entity').sort((a, b) => codePointCompare(a.name, b.name));
    if (!comps.length) lines.push('No views.');
    for (const c of comps) {
      const a = c.annotation;
      lines.push(`### ${c.name}`, '', `${c.kind === 'view' ? `View \`${a.view}\`` : `Projection${a.base ? ` of ${a.base}` : ''}`}${a.position ? `, ${a.position} position` : ''}${c.file ? ` (\`${c.file}\`)` : ''}.`, '');
      if (a.required.length) lines.push(`- Required: ${a.required.map((x) => `\`${x}\``).join(', ')}`);
      if (a.excluded.length) lines.push(`- Excluded: ${a.excluded.map((x) => `\`${x}\``).join(', ')}`);
      if (a.filtered.length) lines.push(`- Not in this position: ${a.filtered.map((x) => `\`${x}\``).join(', ')}`);
      for (const [f, t] of Object.entries(a.tightened)) lines.push(`- Tightened \`${f}\`: ${Object.entries(t).map(([k, x]) => `${k} ${JSON.stringify(x)}`).join(', ')}`);
      for (const [f, t] of Object.entries(a.embedded)) lines.push(`- Embeds \`${f}\`: ${t}`);
      const u = uses.get(c.name) ?? [];
      lines.push(`- Used by: ${u.length ? u.map((x) => `\`${x}\``).join(', ') : 'no endpoint'}`, '');
    }
    const rev = v && isPlainObject(v['x-aspec-rev']) ? v['x-aspec-rev'] as Obj : undefined;
    lines.push('## Revision history', '');
    if (rev && isPlainObject(rev.changes)) {
      lines.push(`Current revision: ${String(rev.revision)}`, '', '| Revision | Ticket |', '| --- | --- |');
      for (const [r, t] of Object.entries(rev.changes).sort((a, b) => Number(b[0]) - Number(a[0]))) lines.push(`| ${r} | ${String(t)} |`);
    } else lines.push('No revisions recorded.');
    lines.push('', '## Relations', '', '```mermaid', 'erDiagram');
    for (const [f, rel] of Object.entries(e.relations)) lines.push(`    ${rel} ||--o{ ${e.name} : "${f}"`);
    for (const o of entities) for (const [f, rel] of Object.entries(o.relations)) if (rel === e.name) lines.push(`    ${e.name} ||--o{ ${o.name} : "${f}"`);
    lines.push('```', '', '## Used by', '');
    const all = new Set<string>();
    for (const c of comps) for (const x of uses.get(c.name) ?? []) all.add(x);
    lines.push(...(all.size ? [...all].sort(codePointCompare).map((x) => `- \`${x}\``) : ['No endpoint.']), '');
    files[`${e.name}.md`] = lines.join('\n');
  }
  files['index.md'] = ['# Model', '', ...entities.map((e) => `- [${e.name}](${e.name}.md)`), '', '```mermaid', ...er, '```', ''].join('\n');
  return files;
}
