import { codePointCompare } from '../util/canon.ts';

export type LinkKind = 'copy-of' | 'copy' | 'derived-from' | 'derived';
export const LINK_KINDS: readonly LinkKind[] = ['copy-of', 'copy', 'derived-from', 'derived'];

export interface LinkLine { kind: LinkKind; target: string; line: number; raw: string }
export interface HeaderBlock {
  /** Ordinary comment lines (raw text, including '#'), in original order. */
  comments: string[];
  links: LinkLine[];
  /** apispectree: lines that are malformed or of an unknown kind (IS-013). */
  malformed: { line: number; raw: string }[];
  /** Number of physical lines the header occupied in the source. */
  lineCount: number;
}

const LINK_RE = /^# apispectree:(\S+) (\S.*)$/;

/**
 * Split the leading comment/blank lines of a file from its body (DD §6.3.6).
 * The header is handled textually so link lines are data, independent of YAML comment attachment.
 */
export function splitHeader(text: string): { header: HeaderBlock; body: string } {
  const lines = text.split('\n');
  const header: HeaderBlock = { comments: [], links: [], malformed: [], lineCount: 0 };
  let i = 0;
  for (; i < lines.length; i++) {
    const l = lines[i]!.replace(/\r$/, '');
    if (l.trim() === '') continue;
    if (!l.startsWith('#')) break;
    const lineNo = i + 1;
    if (l.startsWith('# apispectree:') || l.startsWith('#apispectree:')) {
      const m = LINK_RE.exec(l.trimEnd());
      if (m && (LINK_KINDS as readonly string[]).includes(m[1]!) && !/\s/.test(m[2]!.trim())) {
        header.links.push({ kind: m[1] as LinkKind, target: m[2]!.trim(), line: lineNo, raw: l });
      } else {
        header.malformed.push({ line: lineNo, raw: l });
      }
    } else {
      header.comments.push(l.trimEnd());
    }
  }
  // If the whole file is comments, there is no body.
  header.lineCount = i;
  return { header, body: lines.slice(i).join('\n') };
}

const KIND_RANK: Record<LinkKind, number> = { 'copy-of': 0, 'derived-from': 0, copy: 1, derived: 2 };

export function canonicalLinks(links: { kind: LinkKind; target: string }[]): { kind: LinkKind; target: string }[] {
  return [...links].sort((a, b) => KIND_RANK[a.kind] - KIND_RANK[b.kind] || codePointCompare(a.target, b.target));
}

/** Render the header block: ordinary comments first, then link lines in canonical order. Malformed lines are kept verbatim at the end. */
export function renderHeader(h: { comments: string[]; links: { kind: LinkKind; target: string }[]; malformed?: { raw: string }[] }): string {
  const out: string[] = [...h.comments];
  for (const l of canonicalLinks(h.links)) out.push(`# apispectree:${l.kind} ${l.target}`);
  for (const m of h.malformed ?? []) out.push(m.raw);
  return out.length ? out.join('\n') + '\n' : '';
}
