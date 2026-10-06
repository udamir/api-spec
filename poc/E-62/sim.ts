/**
 * E-62 parallel tickets simulation: N ticket branches cut from the same `main`, each edited, versioned when breaking
 * (`aspec version --auto`) and prepared (track W's `prepare`), then landed in random order through a simulated merge
 * train: the train runs `prepare` against the current `main`; a refusal (CC-011, target moved) makes the ticket run
 * `aspec rebase` (src/change/rebase.ts) and try again; conflicts are counted and resolved by a scripted person.
 */
import { posix } from 'node:path';
import { GitSandbox, withEnv } from '../../test/harness/gitSandbox.ts';
import { cloneState, stateToFiles, type TreeState } from '../../src/change/state.ts';
import { breakingEndpoints, operationsOf, versionAuto } from '../../src/entity/version.ts';
import { stateAt } from '../../src/change/delta.ts';
import { rebase, rebaseAbort, rebaseContinue, rebaseResolve, type RebaseResult } from '../../src/change/rebase.ts';
import { prepare } from '../../src/workflow/prepare.ts';
import type { ChangeConfig } from '../../src/workflow/config.ts';
import { editInPlace } from '../E-56/fixture.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

export interface Ticket { id: string; title: string; edit: (s: TreeState) => TreeState | Promise<TreeState> }

export interface TicketStats {
  ticket: string;
  title: string;
  versioned: number;
  prepares: number;
  rebases: number;
  conflicts: number;
  cases: Record<string, number>;
  landed: boolean;
  failure?: string;
  /** conflicts asked of the person: case, element, detail */
  asked: string[];
  /** the person gave up on the rebase and re-applied the ticket on the current main (counted as manual work) */
  redone: number;
}

export interface SimResult {
  tickets: TicketStats[];
  order: string[];
  ms: number;
  /** main tip after each landing (for the invariants) */
  landings: { ticket: string; commit: string }[];
  sandbox: GitSandbox;
}

function filesWithDeletes(prev: TreeState, next: TreeState, manifest: string): Record<string, string | null> {
  const a = stateToFiles(prev, manifest), b = stateToFiles(next, manifest);
  const out: Record<string, string | null> = {};
  for (const [k, v] of Object.entries(b)) if (a[k] !== v) out[k] = v;
  for (const k of Object.keys(a)) if (!(k in b)) out[k] = null;
  return out;
}

/** Scripted person: keep the branch's change, use an existing successor, version a breaking endpoint, take the target on rule breaks. */
function decide(c: RebaseResult['conflicts'][number]): Parameters<typeof rebaseResolve>[2] {
  if (c.case === 'C3') return { take: 'existing' };
  if (c.case === 'C5') return { version: true };
  if (c.case === 'C4') return { take: 'target' };
  return { take: 'branch' };
}

export async function simulate(o: { base: TreeState; manifest: string; tickets: Ticket[]; seed: number; config?: Partial<ChangeConfig> }): Promise<SimResult> {
  const t0 = performance.now();
  const sb = GitSandbox.create(stateToFiles(o.base, o.manifest));
  const env = <T>(fn: () => Promise<T>) => withEnv(sb.env, fn);
  const stats: TicketStats[] = [];
  // 1. every ticket branches from the same main, edits, versions when breaking, prepares
  for (const t of o.tickets) {
    const st: TicketStats = { ticket: t.id, title: t.title, versioned: 0, prepares: 0, rebases: 0, conflicts: 0, cases: {}, landed: false, asked: [], redone: 0 };
    stats.push(st);
    const branch = `feature/${t.id}-${t.title.replace(/[^a-z0-9]+/gi, '-').toLowerCase().slice(0, 30)}`;
    sb.git(['checkout', '-q', '-b', branch, 'main']);
    const h = await t.edit(cloneState(o.base));
    // the ticket's edit is one commit; `aspec version --auto` (when the edit is breaking) is a second one with its trailer
    sb.commit({ files: filesWithDeletes(o.base, h, o.manifest), message: `${t.id}: ${t.title}` });
    const br = (await breakingEndpoints(o.base, h)).filter((b) => !b.removed);
    if (br.length) {
      const v = await versionAuto(o.base, h, { forkEntity: true });
      if (!v.ok) { st.failure = `version: ${v.findings.map((f) => f.code).join(', ')}`; continue; }
      sb.commit({ files: filesWithDeletes(h, v.state, o.manifest), message: `${t.id}: version --auto\n\nAspec-Version: auto` });
      st.versioned = v.endpoints.length;
    }
    const p = await env(() => prepare({ cwd: sb.dir, target: 'main', validate: false, engine: 'none', ...(o.config ? { config: o.config } : {}) }));
    st.prepares++;
    if (p.status !== 'prepared' && p.status !== 'unchanged') st.failure = `prepare: ${p.status} ${p.findings.map((f) => f.rule).join(', ')}`;
  }
  // 2. merge train in random order
  let x = o.seed >>> 0;
  const rnd = () => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x / 2 ** 32; };
  const order = stats.filter((s) => !s.failure).map((s) => s.ticket);
  for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [order[i], order[j]] = [order[j]!, order[i]!]; }
  const landings: SimResult['landings'] = [];
  const branches = sb.git(['for-each-ref', '--format=%(refname:short)', 'refs/heads/feature/']).stdout.trim().split('\n');
  for (const id of order) {
    const st = stats.find((s) => s.ticket === id)!;
    const branch = branches.find((b) => b.startsWith(`feature/${id}-`))!;
    sb.checkout(branch);
    for (let attempt = 0; attempt < 6 && !st.landed; attempt++) {
      const p = await env(() => prepare({ cwd: sb.dir, target: 'main', validate: false, engine: 'none', ...(o.config ? { config: o.config } : {}) }));
      st.prepares++;
      if (p.status === 'prepared' || p.status === 'unchanged') {
        sb.checkout('main');
        const m = sb.git(['merge', '--no-edit', '--ff', branch], { allowFail: true });
        if (m.code !== 0) { sb.git(['merge', '--abort'], { allowFail: true }); st.failure = 'text conflict after prepare'; sb.checkout(branch); break; }
        landings.push({ ticket: id, commit: sb.head('main') });
        st.landed = true;
        break;
      }
      const rules = p.findings.map((f) => f.rule);
      if (rules.includes('CC-006')) {
        // the target released something this ticket now breaks: version against the current main, commit, retry
        const [mainState, headState] = await Promise.all([env(() => stateAt(sb.dir, 'main')), env(() => stateAt(sb.dir, 'HEAD'))]);
        const v = await versionAuto(mainState, headState, { forkEntity: true });
        if (!v.ok || !v.endpoints.length) { st.failure = `CC-006 not versionable: ${v.findings.map((f) => f.code).join(', ')}`; break; }
        sb.commit({ files: filesWithDeletes(headState, v.state, o.manifest), message: `${id}: version --auto\n\nAspec-Version: auto` });
        st.versioned += v.endpoints.length;
        continue;
      }
      if (!rules.includes('CC-011')) { st.failure = `prepare refused: ${rules.join(', ')}`; break; }
      // the train rejected the ticket: rebase onto the moved main
      let r = await env(() => rebase(sb.dir, { onto: 'main', ...(o.config ? { config: o.config } : {}) }));
      st.rebases++;
      for (const [k, v] of Object.entries(r.counts)) st.cases[k] = (st.cases[k] ?? 0) + v;
      for (let round = 0; r.status === 'conflicts' && round < 4; round++) {
        const open = r.conflicts.filter((c) => c.state === 'open');
        st.conflicts += open.length;
        for (const c of open) {
          st.asked.push(`${c.case} ${c.element}${c.path ? ` ${c.path}` : ''}: ${c.detail}`);
          const res = await env(() => rebaseResolve(sb.dir, c.id, decide(c), 'person'));
          if (!res.ok) st.asked.push(`  refused: ${res.reason} ${JSON.stringify(res.problems ?? [])}`);
        }
        r = await env(() => rebaseContinue(sb.dir));
      }
      if (r.status !== 'done') {
        // the person aborts and re-applies the ticket on the current main (version --auto, commit), then the train retries
        await env(() => rebaseAbort(sb.dir));
        if (st.redone >= 1) { st.failure = `rebase ${r.status}: ${r.reason ?? r.conflicts.filter((c) => c.state === 'open').map((c) => `${c.case} ${c.element}`).join('; ')}`; break; }
        st.redone++;
        st.asked.push(`redo: ${r.conflicts.filter((c) => c.state === 'open').map((c) => `${c.case} ${c.element}`).join('; ')}`);
        const ticket = o.tickets.find((t) => t.id === id)!;
        const mainState = await env(() => stateAt(sb.dir, 'main'));
        const oldHead = await env(() => stateAt(sb.dir, 'HEAD'));
        const h = await ticket.edit(cloneState(mainState));
        sb.git(['checkout', '-q', '-B', branch, 'main']);
        sb.commit({ files: filesWithDeletes(mainState, h, o.manifest), message: `${id}: redo on main` });
        if ((await breakingEndpoints(mainState, h)).some((b) => !b.removed)) {
          const v = await versionAuto(mainState, h, { forkEntity: true });
          if (!v.ok) { st.failure = `redo: version ${v.findings.map((f) => f.code).join(', ')}`; break; }
          sb.commit({ files: filesWithDeletes(h, v.state, o.manifest), message: `${id}: version --auto\n\nAspec-Version: auto` });
          st.versioned += v.endpoints.length;
        }
        void oldHead;
        continue;
      }
    }
    sb.checkout('main');
  }
  return { tickets: stats, order, ms: performance.now() - t0, landings, sandbox: sb };
}

// ---------------------------------------------------------------------------------------------------------------
// ticket generators

const pick = <T>(r: () => number, xs: T[]): T => xs[Math.floor(r() * xs.length)]!;

/**
 * Tickets for an entity tree: edits biased to a hot entity (share `hot`), a realistic mix of field additions,
 * documentation, operation changes, new endpoints, response-view tightenings, wording on the hot entity's `name`
 * (the field everyone touches) and breaking removals (which go through `version --auto`).
 */
export function generatedTickets(base: TreeState, o: { count: number; seed: number; hotEntity: string; hot: number; firstId?: number }): Ticket[] {
  let x = o.seed >>> 0;
  const r = () => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x / 2 ** 32; };
  const entities = [...base.files.keys()].filter((k) => base.files.get(k)!.kind === 'entity' && /^model\/[^/]+\/[^/]+\.yaml$/.test(k)).sort();
  const hotFile = entities.find((e) => e.endsWith(`/${o.hotEntity}.yaml`))!;
  const kinds = ['field', 'field', 'doc', 'doc', 'param', 'response', 'endpoint', 'tighten', 'wording', 'breaking'] as const;
  const out: Ticket[] = [];
  for (let i = 0; i < o.count; i++) {
    const id = `LB-${(o.firstId ?? 300) + i}`;
    const ent = r() < o.hot ? hotFile : pick(r, entities);
    const dir = posix.dirname(ent);
    const kind = pick(r, [...kinds]);
    const tag = `t${i}`;
    const ops = [...operationsOf(base).values()].filter((op) => JSON.stringify(base.files.get(op.file)!.value).includes(`/${posix.basename(dir)}/`));
    const op = ops.length ? pick(r, ops) : pick(r, [...operationsOf(base).values()]);
    const fields = Object.entries((base.files.get(ent)!.value as Any).properties ?? {}).filter(([k, v]: Any) => k !== 'id' && v && typeof v === 'object' && !v.$ref).map(([k]) => k);
    const field = fields.length ? pick(r, fields) : 'name';
    const readView = [...base.files.keys()].find((k) => k === `${dir}/views/read.yaml`);
    let edit: Ticket['edit'];
    let title: string;
    switch (kind) {
      case 'field': title = `add ${tag} to ${posix.basename(dir)}`; edit = (s) => { editInPlace(s, ent, (v) => { v.properties[`${tag}Note`] = { type: 'string', maxLength: 256 }; }); return s; }; break;
      case 'doc': title = `document ${posix.basename(dir)}.${field}`; edit = (s) => { editInPlace(s, ent, (v) => { if (v.properties[field]) v.properties[field].description = `${field} (${id})`; }); return s; }; break;
      case 'param': title = `filter on ${op.key}`; edit = (s) => { editInPlace(s, op.file, (v) => { v.parameters = [...(v.parameters ?? []), { name: `${tag}Filter`, in: 'query', schema: { type: 'string' } }]; }); return s; }; break;
      case 'response': title = `conflict response on ${op.key}`; edit = (s) => { editInPlace(s, op.file, (v) => { v.responses['409'] ??= { description: `Conflict (${id})` }; }); return s; }; break;
      case 'endpoint': title = `new endpoint ${tag}`; edit = (s) => { editInPlace(s, `paths/v1/tickets/${tag}/getApiV1Tickets${tag.toUpperCase()}.yaml`, () => ({ 'x-aspec-route': `GET /api/v1/tickets/${tag}`, responses: { '200': { description: tag } } })); return s; }; break;
      case 'tighten': title = `bound ${field} in ${posix.basename(dir)} read`; edit = (s) => { if (readView) editInPlace(s, readView, (v) => { const ov = v.allOf[1] ??= {}; ov.properties ??= {}; if (ov.properties[field] !== false) ov.properties[field] = { ...(ov.properties[field] ?? {}), description: `read ${field} (${id})` }; }); return s; }; break;
      case 'wording': title = `wording of ${o.hotEntity}.name`; edit = (s) => { editInPlace(s, hotFile, (v) => { if (v.properties.name) v.properties.name.description = `Name as worded by ${id}`; }); return s; }; break;
      default: title = `remove ${field} from ${posix.basename(dir)}`; edit = (s) => {
        editInPlace(s, ent, (v) => { delete v.properties[field]; });
        for (const vf of [...s.files.keys()].filter((k) => k.startsWith(`${dir}/views/`))) editInPlace(s, vf, (v) => { const ov = v.allOf?.[1]; if (!ov) return; if (Array.isArray(ov.required)) { ov.required = ov.required.filter((q: string) => q !== field); if (!ov.required.length) delete ov.required; } if (ov.properties && ov.properties[field] !== undefined && ov.properties[field] !== false) delete ov.properties[field]; });
        return s;
      };
    }
    out.push({ id, title, edit });
  }
  return out;
}
