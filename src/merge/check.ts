/**
 * Post-merge check adapter (DD §6.14.9 step 5): runs `check` through a dynamic import of Track C's `runCheck`
 * (engine 'none': graph, tree and link rules are enough for MG-004/MG-005/MG-010); falls back to tree findings plus
 * reference-graph errors when `src/lint/check.ts` is unavailable.
 */
import { loadTree, type Tree } from '../layout/tree.ts';
import { buildGraph } from '../graph/graph.ts';
import { contextId, fingerprint, makeFinding, type Finding } from '../report/types.ts';
import type { FileStore, RepoPath } from '../store/store.ts';
import { messageText } from '../report/messages.ts';

export interface CheckOutcome { tree: Tree; findings: Finding[]; engine: 'runCheck' | 'fallback' }

export async function checkStore(store: FileStore, opts: { fallbackOnly?: boolean } = {}): Promise<CheckOutcome> {
  const tree = await loadTree(store);
  if (!opts.fallbackOnly) {
    try {
      const m = (await import('../lint/check.ts')) as { runCheck?: (t: Tree, o: Record<string, unknown>) => Promise<{ findings: Finding[] }> };
      if (m.runCheck) {
        const r = await m.runCheck(tree, { engine: 'none', noCache: true });
        return { tree, findings: r.findings, engine: 'runCheck' };
      }
    } catch { /* fall back */ }
  }
  const findings = [...tree.findings];
  const g = buildGraph(tree);
  for (const e of g.edges) {
    if (e.error === 'missing' || (e.kind === 'link-operation' && !e.to)) {
      findings.push(makeFinding({ rule: 'RF-002', level: 'E', file: e.from, pointer: e.pointer, template: 'target-missing', text: messageText('RF-002', 'target-missing', {}), actual: e.raw }));
    }
  }
  return { tree, findings, engine: 'fallback' };
}

export const isBlocking = (f: Finding): boolean => f.level === 'E';

/** Fingerprint of a finding with its file mapped (P-12). */
export function mappedFingerprint(f: Finding, map?: (p: RepoPath) => RepoPath): string {
  const file = f.location.file ?? '';
  return fingerprint(f.rule, map ? map(file) : file, f.identityPath ?? f.location.pointer ?? '', contextId(f.context));
}

/** MG rule for a post-merge regression (HLD §6.4: MG-004 and MG-005 are special cases of MG-010). */
export function regressionRule(f: Finding): 'MG-004' | 'MG-005' | 'MG-010' {
  if (f.rule === 'RF-002') return 'MG-004';
  if (f.rule === 'TR-010' || f.rule === 'TR-013' || f.rule === 'TR-004') return 'MG-005';
  return 'MG-010';
}
