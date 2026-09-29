/** Name encoding (HLD §2.2, DD §6.4.1). */

export type NameKind = 'operationId' | 'component' | 'examplePart';

const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const COMPONENT_RE = /^[a-zA-Z0-9._-]+$/;

function pctBytes(ch: string): string {
  return [...Buffer.from(ch, 'utf8')].map((b) => '%' + b.toString(16).toUpperCase().padStart(2, '0')).join('');
}

function reserveFix(s: string): string {
  const base = s.split('.')[0]!;
  return RESERVED.test(base) ? pctBytes(s[0]!) + s.slice(1) : s;
}

export function encodeName(name: string, kind: NameKind): string {
  if (kind === 'component') {
    if (!COMPONENT_RE.test(name)) throw new Error(`invalid component name: ${name}`);
    return reserveFix(name);
  }
  const s = name.normalize('NFC');
  let out = '';
  const chars = [...s];
  chars.forEach((ch, i) => {
    const keep = /^[A-Za-z0-9_-]$/.test(ch) || (ch === '.' && i !== 0 && i !== chars.length - 1 && kind === 'operationId');
    if (keep) out += ch;
    else if (ch === '.' && kind === 'examplePart') out += pctBytes(ch);
    else if (ch === ' ' && i !== chars.length - 1 && kind === 'operationId') out += pctBytes(ch);
    else out += pctBytes(ch);
  });
  return reserveFix(out);
}

export function decodeName(encoded: string): string {
  const bytes: number[] = [];
  for (let i = 0; i < encoded.length; ) {
    if (encoded[i] === '%' && /^[0-9A-Fa-f]{2}$/.test(encoded.slice(i + 1, i + 3))) {
      bytes.push(parseInt(encoded.slice(i + 1, i + 3), 16));
      i += 3;
    } else {
      bytes.push(...Buffer.from(encoded[i]!, 'utf8'));
      i++;
    }
  }
  return Buffer.from(bytes).toString('utf8');
}

export function isCanonical(encoded: string, kind: NameKind): boolean {
  try {
    return encodeName(decodeName(encoded), kind) === encoded;
  } catch {
    return false;
  }
}

/** ASCII case-fold key (encoded names are ASCII). */
export function foldKey(encoded: string): string {
  return encoded.replace(/[A-Z]/g, (c) => c.toLowerCase());
}

export interface BudgetViolation { path: string; reason: 'segment' | 'total'; length: number; limit: number }

export function checkBudget(repoPath: string, opts: { clonePrefixLength?: number; maxPathLength?: number } = {}): BudgetViolation[] {
  const out: BudgetViolation[] = [];
  for (const seg of repoPath.split('/')) {
    const n = Buffer.byteLength(seg, 'utf8');
    if (n > 120) out.push({ path: repoPath, reason: 'segment', length: n, limit: 120 });
  }
  const limit = opts.maxPathLength ?? 259 - (opts.clonePrefixLength ?? 60);
  if (repoPath.length > limit) out.push({ path: repoPath, reason: 'total', length: repoPath.length, limit });
  return out;
}
