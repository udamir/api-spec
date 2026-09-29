import { Document, isCollection, isScalar, parse, visit, type Node, type ToStringOptions } from 'yaml';
import { orderAst } from '../normalize/order.ts';
import { renderHeader, type LinkKind } from './header.ts';

/** Pinned serializer options — part of the tree format (HLD §2.5). */
export const SERIALIZER_OPTIONS: ToStringOptions = {
  lineWidth: 0,
  minContentWidth: 0,
  indent: 2,
  indentSeq: true,
  defaultStringType: 'PLAIN',
  defaultKeyType: 'PLAIN',
  doubleQuotedAsJSON: false,
  singleQuote: false,
  blockQuote: true,
  collectionStyle: 'block',
  directives: false,
};
export const SERIALIZER_ID = 'yaml@2.9.1';

export interface HeaderInput { comments?: string[]; links?: { kind: LinkKind; target: string }[]; malformed?: { raw: string }[] }

const YAML11_WORDS = /^(?:[yYnN]|[yY]es|YES|[nN]o|NO|[tT]rue|TRUE|[fF]alse|FALSE|[oO]n|ON|[oO]ff|OFF|~|[nN]ull|NULL)$/;
/** Characters that plain or block style must not carry (YAML 1.1 line breaks, BOM, NBSP, controls). */
const UNSAFE_CHARS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00a0\u2028\u2029\ufeff\r]/;

/**
 * E-01 fix: the pinned library quotes only strings that are ambiguous under the YAML 1.2 core schema.
 * Strings that other consumers (YAML 1.1 parsers such as js-yaml's timestamp type or PyYAML) would read as
 * another type (`2026-09-27`, `on`, `yes`, `1_000`, `12:30:00`, `0b101`) are double-quoted too (DD §6.3.2),
 * and multi-line strings with trailing whitespace on a line are double-quoted instead of written as fragile block literals.
 */
export function forcedQuote(s: string): boolean {
  if (UNSAFE_CHARS.test(s)) return true;
  if (s.includes('\n')) return s.split('\n').some((l) => /[ \t]$/.test(l));
  if (s.length > 64) return false;
  if (YAML11_WORDS.test(s)) return true;
  if (/^[-+]?[0-9]+$/.test(s)) return true;
  if (/^[-+.0-9]/.test(s)) {
    let r = yaml11Cache.get(s);
    if (r === undefined) {
      try {
        const v = parse(s, { version: '1.1' });
        r = typeof v !== 'string' || v !== s;
      } catch { r = true; }
      if (yaml11Cache.size > 50000) yaml11Cache.clear();
      yaml11Cache.set(s, r);
    }
    return r;
  }
  return false;
}
const yaml11Cache = new Map<string, boolean>();

/** Reset styles so the pinned serializer chooses them; never changes types. */
function resetStyles(doc: Document): void {
  visit(doc, {
    Node(_k, n) {
      const node = n as Node & { flow?: boolean; format?: string; minFractionDigits?: number; spaceBefore?: boolean };
      if (isCollection(node)) node.flow = false;
      if (isScalar(node)) {
        node.type = typeof node.value === 'string' && forcedQuote(node.value) ? 'QUOTE_DOUBLE' : undefined;
        if (typeof node.value === 'number') { delete node.format; delete node.minFractionDigits; }
      }
      node.spaceBefore = false;
    },
  });
}

/** Canonical bytes of a document (orders in place). */
export function serializeDoc(doc: Document, rootCtx: string, header: HeaderInput = {}): string {
  if (doc.contents) orderAst(doc.contents, rootCtx);
  resetStyles(doc);
  doc.commentBefore = null;
  // E-02 fix: a leading comment on the root node (for example after moveTo into a new document) becomes an ordinary
  // header comment; otherwise the library prints it after a `---` marker, which is not canonical.
  const rootNode = doc.contents as { commentBefore?: string | null } | null;
  const rootComments = rootNode?.commentBefore ? rootNode.commentBefore.split('\n').map((l) => `#${l}`.trimEnd()) : [];
  if (rootNode) rootNode.commentBefore = null;
  let body = doc.contents === null || doc.contents === undefined ? '' : doc.toString(SERIALIZER_OPTIONS);
  body = body
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => (/^\s*#/.test(l) ? l.trimEnd() : l))
    .join('\n');
  // E-01 fix: exactly one final newline, except that the trailing blank lines of a keep-chomped (`|+`) block scalar
  // ending the document are content; stripping them changed the value.
  if (!body.endsWith('\n')) body += '\n';
  if (body === '\n') body = '';
  const head = renderHeader({ comments: [...(header.comments ?? []), ...rootComments], links: header.links ?? [], malformed: header.malformed ?? [] });
  return head + body;
}

/** Canonical bytes of a plain JS value. */
export function serializeValue(value: unknown, rootCtx: string, header: HeaderInput = {}): string {
  const doc = new Document(value, { version: '1.2' });
  return serializeDoc(doc, rootCtx, header);
}
