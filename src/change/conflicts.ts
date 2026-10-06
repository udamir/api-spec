/**
 * Rebase conflicts (EMD §13.6 cases C1–C5, task E-59): the conflict record with a stable ID, the three values, the
 * classification of each side for every endpoint it reaches and the commands that resolve it; the `status` report in
 * text, JSON and Markdown; conflict blocks in working files (the v1.8 E-19 rendering) and reading them back; and the
 * validation of a resolution (a resolution that breaks a rule is refused with the finding).
 */
import { codePointCompare, isPlainObject, sha256 } from '../util/canon.ts';
import { rootContextForKind } from '../oas/context.ts';
import { serializeValue } from '../yaml/serialize.ts';
import { findConflictMarkers, parseYaml, toValue } from '../yaml/parse.ts';
import { renderConflicts } from '../merge/render.ts';
import { childDesc, elemDesc, elementIds, kindOf, rootDesc, splitIdPath } from '../merge/model.ts';
import { joinElement, joinKey } from '../oas/context.ts';
import { cloneState, type TreeState } from './state.ts';
import { idGet, idSet, type Resolution } from './delta.ts';
import { refsOf, resolveRef, treeOf, looserKeywords } from '../entity/version.ts';
import type { ChangeClass } from '../compare/types.ts';

export type ConflictCase = 'C1' | 'C2' | 'C3' | 'C4' | 'C5';
export type ResolutionOption = 'target' | 'branch' | 'value' | 'version' | 'existing';

export interface RebaseConflict {
  /** stable ID: `r` + 8 hex of sha256(file, identity path, operation kind) — the same after `--abort` and a new rebase */
  id: string;
  case: ConflictCase;
  element: string;
  /** delta operation that conflicts (none for C4/C5, which come from validating the replayed result) */
  op?: string;
  file?: string;
  path?: string;
  /** the three values: the merge base, the target tip, the branch */
  values: { base?: unknown; target?: unknown; branch?: unknown };
  /** C4: the rule the replayed result breaks */
  rule?: string;
  detail: string;
  /** classification of each side for every endpoint that reaches the element */
  endpoints: { key: string; target?: ChangeClass; branch?: ChangeClass }[];
  options: ResolutionOption[];
  /** the tickets behind each side: the target's last stamp on the element, the branch's ticket */
  tickets?: { target?: string; branch?: string };
  commands: string[];
  state: 'open' | 'resolved';
  resolution?: Resolution;
  labels?: string[];
}

export function conflictIdOf(parts: (string | undefined)[]): string {
  return `r${sha256(parts.map((p) => p ?? '').join('\u0000')).slice(0, 8)}`;
}

/** Resolution commands of a conflict (the `--take`, `--value-file`, `--version` forms of EMD §13.6). */
export function commandsFor(c: Pick<RebaseConflict, 'id' | 'options'>): string[] {
  const out: string[] = [];
  for (const o of c.options) {
    if (o === 'target') out.push(`aspec rebase resolve ${c.id} --take target`);
    if (o === 'branch') out.push(`aspec rebase resolve ${c.id} --take branch`);
    if (o === 'value') out.push(`aspec rebase resolve ${c.id} --value-file <file.yaml>`);
    if (o === 'version') out.push(`aspec rebase resolve ${c.id} --version`);
    if (o === 'existing') out.push(`aspec rebase resolve ${c.id} --take existing`);
  }
  out.push('aspec rebase --continue', 'aspec rebase --abort');
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// status report

export interface RebaseStatusData {
  branch: string;
  onto: string;
  ticket?: string;
  open: RebaseConflict[];
  resolved: RebaseConflict[];
  applied: number;
}

const short = (v: unknown): string => { const t = v === undefined ? '(absent)' : JSON.stringify(v); return t.length > 100 ? `${t.slice(0, 97)}...` : t; };

/** `aspec rebase status` in `text`, `json` or `md`. */
export function renderStatus(s: RebaseStatusData, format: 'text' | 'json' | 'md'): string {
  if (format === 'json') return JSON.stringify({ branch: s.branch, onto: s.onto, ticket: s.ticket, applied: s.applied, open: s.open, resolved: s.resolved }, null, 2) + '\n';
  const lines: string[] = [];
  const md = format === 'md';
  lines.push(md ? `## Rebase of ${s.branch} onto ${s.onto.slice(0, 12)}` : `rebase ${s.branch} onto ${s.onto.slice(0, 12)}${s.ticket ? ` (${s.ticket})` : ''}`);
  lines.push(`${s.open.length} open conflict(s), ${s.resolved.length} resolved, ${s.applied} operation(s) applied`);
  for (const c of [...s.open, ...s.resolved]) {
    lines.push('');
    lines.push(md ? `### ${c.id} ${c.case} ${c.element} (${c.state})` : `${c.id} ${c.case} ${c.state} ${c.element}${c.path ? ` ${c.path}` : ''}`);
    lines.push(`${md ? '- ' : '  '}${c.detail}${c.rule ? ` [${c.rule}]` : ''}`);
    lines.push(`${md ? '- ' : '  '}base: ${short(c.values.base)}`);
    lines.push(`${md ? '- ' : '  '}target: ${short(c.values.target)}`);
    lines.push(`${md ? '- ' : '  '}branch: ${short(c.values.branch)}`);
    if (c.tickets) lines.push(`${md ? '- ' : '  '}tickets: target ${c.tickets.target ?? '(none)'}, branch ${c.tickets.branch ?? '(none)'}`);
    if (c.endpoints.length) lines.push(`${md ? '- ' : '  '}endpoints: ${c.endpoints.map((e) => `${e.key} (target ${e.target ?? 'unchanged'}, branch ${e.branch ?? 'unchanged'})`).join('; ')}`);
    if (c.labels?.length) lines.push(`${md ? '- ' : '  '}labels: ${c.labels.join(', ')}`);
    if (c.state === 'resolved' && c.resolution) lines.push(`${md ? '- ' : '  '}resolution: ${c.resolution.decision}${c.resolution.by ? ` by ${c.resolution.by}` : ''}`);
    else for (const cmd of c.commands) lines.push(md ? `- \`${cmd}\`` : `  $ ${cmd}`);
  }
  return lines.join('\n') + '\n';
}

// ---------------------------------------------------------------------------------------------------------------
// conflict blocks in working files

/** Identity path with positional steps (`[@n]`) turned into the engine's element ids (anchors of the renderer). */
export function enginePath(value: unknown, rootCtx: string, path: string): string {
  let cur = value;
  let d = rootDesc(rootCtx);
  let out = '';
  for (const step of splitIdPath(path) as ({ key: string } | { id: string })[]) {
    const { ctx } = kindOf(d, cur ?? {});
    if ('key' in step) { out = joinKey(out, step.key); cur = isPlainObject(cur) ? cur[step.key] : undefined; d = childDesc(ctx, step.key); continue; }
    const arr = Array.isArray(cur) ? cur : [];
    const ids = elementIds(ctx, d.key, arr);
    const i = step.id.startsWith('@') ? Number(step.id.slice(1)) : ids.indexOf(step.id);
    out = joinElement(out, i >= 0 && i < ids.length ? ids[i]! : step.id);
    cur = i >= 0 ? arr[i] : undefined;
    d = elemDesc(ctx);
  }
  return out;
}

/**
 * Text of a file with conflict blocks for its open conflicts: `current` is the target's value (what the replay
 * kept), `incoming` the branch's, `base` the merge base's.
 */
export function fileWithBlocks(s: TreeState, file: string, conflicts: RebaseConflict[]): string | undefined {
  const f = s.files.get(file);
  if (!f) return undefined;
  const ctx = rootContextForKind(f.kind);
  let base = f.value, inc = f.value;
  const anchors: { id: string; anchor: string }[] = [];
  for (const c of conflicts) {
    if (c.path === undefined || c.path === '') continue;
    const b = idSet(base, ctx, c.path, c.values.base);
    const i = idSet(inc, ctx, c.path, c.values.branch);
    if (b.ok) base = b.value;
    if (i.ok) inc = i.value;
    anchors.push({ id: c.id, anchor: enginePath(f.value, ctx, c.path) });
  }
  const text = (v: unknown) => serializeValue(v, ctx, {});
  const cur = text(f.value);
  if (!anchors.length) return cur;
  return renderConflicts({ current: cur, base: text(base), incoming: text(inc) }, ctx, anchors, 7, { current: 'target', base: 'base', incoming: 'branch' }).text;
}

/** Read a resolved node back from a working file the person edited; `undefined` while it still has markers. */
export function readBack(text: string, kind: Parameters<typeof rootContextForKind>[0], path: string): { resolved: boolean; value?: unknown } {
  if (findConflictMarkers(text).length) return { resolved: false };
  const p = parseYaml(text);
  if (!p.ok) return { resolved: false };
  const v = toValue(p);
  return { resolved: true, value: path === '' ? v : idGet(v, rootContextForKind(kind), path) };
}

// ---------------------------------------------------------------------------------------------------------------
// validation of a replayed state (C4) and of resolutions

export interface ValidationProblem { rule: string; file: string; path: string; detail: string }

/**
 * Rule checks a replay can break although both sides passed alone (EMD §13.6 C4): dangling references (CC-009, a
 * `$ref` to a file that does not exist), a view requiring a field its entity does not define and the view does not
 * add (ME-007), a view loosening an entity constraint (ME-004), unsatisfiable bounds in one schema object (SC-UNSAT, not
 * in the EMD catalogue: e.g. one side raised `minLength`, the other lowered `maxLength`), and tree-load findings.
 */
export async function validateState(s: TreeState): Promise<ValidationProblem[]> {
  const out: ValidationProblem[] = [];
  for (const [file, f] of [...s.files].sort((a, b) => codePointCompare(a[0], b[0]))) {
    for (const r of refsOf(f.value)) {
      const t = resolveRef(file, r);
      if (t && !s.files.has(t)) out.push({ rule: 'CC-009', file, path: refPathOf(f.value, r), detail: `reference ${r} points to a missing file ${t}` });
    }
    if (f.kind === 'entity-view' && isPlainObject(f.value) && Array.isArray(f.value.allOf)) {
      const all = f.value.allOf as unknown[];
      const er = isPlainObject(all[0]) && typeof all[0].$ref === 'string' ? resolveRef(file, all[0].$ref) : undefined;
      const ent = er ? s.files.get(er)?.value : undefined;
      const ep = isPlainObject(ent) && isPlainObject(ent.properties) ? ent.properties as Record<string, unknown> : undefined;
      const over = isPlainObject(all[1]) ? all[1] : undefined;
      if (ep && over) {
        const vp = isPlainObject(over.properties) ? over.properties as Record<string, unknown> : {};
        for (const r of Array.isArray(over.required) ? over.required as string[] : []) {
          if (!(r in ep) && !(r in vp)) out.push({ rule: 'ME-007', file, path: 'allOf[@1]/required', detail: `view requires ${r}, which the entity does not define` });
          else if (vp[r] === false) out.push({ rule: 'ME-007', file, path: 'allOf[@1]/required', detail: `view requires ${r}, which it excludes` });
        }
        for (const [k, x] of Object.entries(vp)) {
          const loose = isPlainObject(x) && isPlainObject(ep[k]) ? looserKeywords(ep[k] as Record<string, unknown>, x) : [];
          for (const kw of loose) out.push({ rule: 'ME-004', file, path: `allOf[@1]/properties/${k}`, detail: `view loosens ${k}.${kw} of the entity` });
        }
      }
    }
  }
  // unsatisfiable bounds in one schema object (both sides valid alone; the replay combined them)
  for (const [file, f] of [...s.files].sort((a, b) => codePointCompare(a[0], b[0]))) {
    if (!['entity', 'entity-view', 'entity-fragment', 'local-schema', 'shared-type', 'shared-enum', 'operation'].includes(f.kind)) continue;
    walkSchemas(f.value, '', (node, path) => {
      for (const [lo, hi] of [['minLength', 'maxLength'], ['minimum', 'maximum'], ['minItems', 'maxItems'], ['minProperties', 'maxProperties']] as const) {
        const a = node[lo], b = node[hi];
        if (typeof a === 'number' && typeof b === 'number' && a > b) out.push({ rule: 'SC-UNSAT', file, path, detail: `${lo} ${a} is greater than ${hi} ${b}` });
      }
    });
  }
  try {
    const t = await treeOf(s);
    for (const f of t.findings) if (f.level === 'E') out.push({ rule: f.rule, file: s.root && (f.location.file ?? '').startsWith(`${s.root}/`) ? f.location.file!.slice(s.root.length + 1) : (f.location.file ?? ''), path: '', detail: f.message.text });
  } catch (e) { out.push({ rule: 'IN-000', file: '', path: '', detail: String(e) }); }
  return out;
}

function walkSchemas(v: unknown, path: string, visit: (node: Record<string, unknown>, path: string) => void): void {
  if (Array.isArray(v)) { v.forEach((x, i) => walkSchemas(x, `${path}[@${i}]`, visit)); return; }
  if (!isPlainObject(v)) return;
  visit(v, path);
  for (const [k, x] of Object.entries(v)) walkSchemas(x, path === '' ? k.replace(/~/g, '~0').replace(/\//g, '~1') : `${path}/${k.replace(/~/g, '~0').replace(/\//g, '~1')}`, visit);
}

function refPathOf(v: unknown, ref: string, path = ''): string {
  if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) { const p = refPathOf(v[i], ref, `${path}[@${i}]`); if (p !== '\u0000') return p; } return '\u0000'; }
  if (!isPlainObject(v)) return '\u0000';
  if (v.$ref === ref) return path;
  for (const [k, x] of Object.entries(v)) { const p = refPathOf(x, ref, path === '' ? k.replace(/~/g, '~0').replace(/\//g, '~1') : `${path}/${k.replace(/~/g, '~0').replace(/\//g, '~1')}`); if (p !== '\u0000') return p; }
  return '\u0000';
}

export const problemKey = (p: ValidationProblem) => `${p.rule}\u0000${p.file}\u0000${p.detail}`;

/** Problems a resolution value would introduce (applied to a copy of the state at the conflict's node). */
export async function checkResolution(s: TreeState, c: RebaseConflict, value: unknown): Promise<ValidationProblem[]> {
  if (!c.file || c.path === undefined) return [];
  const before = new Set((await validateState(s)).map(problemKey));
  const t = cloneState(s);
  const f = t.files.get(c.file);
  if (!f && c.path !== '') return [];
  if (c.path === '') { if (value === undefined) t.files.delete(c.file); else t.files.set(c.file, { kind: f?.kind ?? 'unknown', value }); }
  else { const r = idSet(f!.value, rootContextForKind(f!.kind), c.path, value); if (r.ok) f!.value = r.value; }
  return (await validateState(t)).filter((p) => !before.has(problemKey(p)));
}

/** Endpoints (route keys) whose operation file reaches `file` through references. */
export function endpointsReaching(s: TreeState, file: string, ops: { key: string; file: string }[], closure: (f: string) => Set<string>): string[] {
  return ops.filter((o) => o.file === file || closure(o.file).has(file)).map((o) => o.key).sort(codePointCompare);
}

