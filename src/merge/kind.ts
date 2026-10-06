/** File kind from the merged path alone (DD §6.14.1 step 1, proposal P-8): the driver never reads the manifest. */
import type { TreeFileKind } from '../layout/tree.ts';

/** Entity-model file kinds by path (mirrors `classifyModel` in layout/tree.ts without importing it into the driver bundle). */
function classifyModelKind(rel: string): TreeFileKind {
  const m = /^model\/(?:v\d+\/)?([^/]+)\/(.+)$/.exec(rel);
  if (!m) return 'unknown';
  const rest = m[2]!;
  if (rest === `${m[1]}.yaml`) return 'entity';
  if (rest === 'examples.yaml') return 'entity-examples';
  if (/^views\/(?:v\d+\/)?[^/]+\.yaml$/.test(rest)) return 'entity-view';
  if (/^fields\/[^/]+\.yaml$/.test(rest)) return 'entity-fragment';
  return 'unknown';
}

export function fileKindFromPath(p: string): TreeFileKind {
  const norm = p.replace(/\\/g, '/');
  const mi = norm.startsWith('model/') ? 0 : norm.lastIndexOf('/model/') + 1;
  if (mi === 0 && norm.startsWith('model/') || mi > 0) {
    const k = classifyModelKind(norm.slice(mi));
    if (k !== 'unknown') return k;
  }
  const segs = norm.split('/');
  const base = segs[segs.length - 1] ?? '';
  let k = -1;
  for (let i = segs.length - 2; i >= 0; i--) if (segs[i] === 'operations' || segs[i] === 'shared' || segs[i] === 'exports') { k = i; break; }
  if (k < 0) {
    if (base === 'openapi.yaml') return 'root';
    // paths layout (HLD 1.10): <folder>/<operationId>.yaml, <folder>/schemas/<Name>.yaml, <folder>/examples/<file>.yaml
    if (!base.endsWith('.yaml') || segs.length < 2 || base === 'aspec.yaml' || segs.includes('upstream') || segs.includes('templates')) return 'unknown';
    const parent = segs[segs.length - 2];
    if (parent === '_schemas') return 'local-schema';
    if (parent === '_examples') return 'operation-examples';
    return 'operation';
  }
  const rest = segs.slice(k + 1);
  const top = segs[k];
  if (top === 'operations') {
    if (rest.length === 2 && rest[1] === 'operation.yaml') return 'operation';
    if (rest.length === 3 && rest[1] === 'schemas' && rest[2]!.endsWith('.yaml')) return 'local-schema';
    if (rest.length === 3 && rest[1] === 'examples' && rest[2]!.endsWith('.yaml')) return 'local-example';
    return 'unknown';
  }
  if (top === 'exports') return rest.length === 1 && rest[0]!.endsWith('.yaml') ? 'export' : 'unknown';
  if (rest.length !== 2 || !rest[1]!.endsWith('.yaml')) return 'unknown';
  switch (rest[0]) {
    case 'enums': return 'shared-enum';
    case 'types': return 'shared-type';
    case 'errors': return 'shared-error';
    case 'schemas': return 'shared-exception';
    case 'securitySchemes': return 'security-scheme';
    case 'examples': return 'shared-examples';
    default: return 'unknown';
  }
}
