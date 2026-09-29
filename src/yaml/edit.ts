import { Document, isMap, isScalar, isSeq, Pair, Scalar, YAMLMap, type Node, type YAMLSeq } from 'yaml';

/** Comment-preserving AST edit primitives (DD §6.3.5). Paths are JSON value paths. */
export type Path = (string | number)[];

function keyOf(p: Pair): string {
  return isScalar(p.key) ? String(p.key.value) : String(p.key);
}

export function nodeAt(doc: Document, path: Path): unknown {
  let cur: unknown = doc.contents;
  for (const seg of path) {
    if (isMap(cur)) cur = (cur.items.find((p) => keyOf(p as Pair) === String(seg)) as Pair | undefined)?.value;
    else if (isSeq(cur)) cur = cur.items[Number(seg)];
    else return undefined;
  }
  return cur;
}

export function pairAt(doc: Document, path: Path): { map: YAMLMap; pair: Pair; index: number } | undefined {
  const parent = nodeAt(doc, path.slice(0, -1));
  if (!isMap(parent)) return undefined;
  const k = String(path[path.length - 1]);
  const index = parent.items.findIndex((p) => keyOf(p as Pair) === k);
  return index < 0 ? undefined : { map: parent as YAMLMap, pair: parent.items[index] as Pair, index };
}

/** Replace a value; keeps the pair's key comments and the old value's trailing comment. */
export function setAt(doc: Document, path: Path, value: unknown): void {
  const parent = nodeAt(doc, path.slice(0, -1));
  const last = path[path.length - 1]!;
  const newNode = doc.createNode(value) as Node;
  if (isMap(parent)) {
    const pair = parent.items.find((p) => keyOf(p as Pair) === String(last)) as Pair | undefined;
    if (!pair) { parent.items.push(new Pair(new Scalar(String(last)), newNode)); return; }
    const old = pair.value as Node & { comment?: string | null; commentBefore?: string | null };
    if (old && (old as { comment?: string }).comment) (newNode as { comment?: string | null }).comment = old.comment;
    if (old && (old as { commentBefore?: string }).commentBefore) (newNode as { commentBefore?: string | null }).commentBefore = old.commentBefore;
    pair.value = newNode;
  } else if (isSeq(parent)) {
    const i = Number(last);
    const old = parent.items[i] as Node & { comment?: string | null; commentBefore?: string | null };
    if (old?.comment) (newNode as { comment?: string | null }).comment = old.comment;
    if (old?.commentBefore) (newNode as { commentBefore?: string | null }).commentBefore = old.commentBefore;
    parent.items[i] = newNode;
  } else if (path.length === 0) {
    doc.contents = newNode as never;
  } else throw new Error(`setAt: no container at ${JSON.stringify(path)}`);
}

/** Insert a key into a map at a position (default: end; ordering planner places it later for non-ordered maps). */
export function insertAt(doc: Document, mapPath: Path, key: string, value: unknown, position?: number): void {
  const map = nodeAt(doc, mapPath);
  if (!isMap(map)) throw new Error(`insertAt: not a map at ${JSON.stringify(mapPath)}`);
  if (map.items.some((p) => keyOf(p as Pair) === key)) throw new Error(`insertAt: key exists: ${key}`);
  const pair = new Pair(new Scalar(key), doc.createNode(value));
  const pos = position === undefined ? map.items.length : Math.max(0, Math.min(position, map.items.length));
  map.items.splice(pos, 0, pair);
}

/** Insert an element into a sequence. */
export function insertElement(doc: Document, seqPath: Path, value: unknown, position?: number): void {
  const seq = nodeAt(doc, seqPath);
  if (!isSeq(seq)) throw new Error('insertElement: not a sequence');
  const pos = position === undefined ? seq.items.length : position;
  seq.items.splice(pos, 0, doc.createNode(value));
}

/** Remove a pair or element together with its attached comments. */
export function removeAt(doc: Document, path: Path): unknown {
  const parent = nodeAt(doc, path.slice(0, -1));
  const last = path[path.length - 1]!;
  if (isMap(parent)) {
    const i = parent.items.findIndex((p) => keyOf(p as Pair) === String(last));
    if (i < 0) return undefined;
    const [removed] = parent.items.splice(i, 1);
    return removed;
  }
  if (isSeq(parent)) return parent.items.splice(Number(last), 1)[0];
  throw new Error('removeAt: no container');
}

export function renameKey(doc: Document, mapPath: Path, from: string, to: string): void {
  const map = nodeAt(doc, mapPath);
  if (!isMap(map)) throw new Error('renameKey: not a map');
  const pair = map.items.find((p) => keyOf(p as Pair) === from) as Pair | undefined;
  if (!pair) throw new Error(`renameKey: missing ${from}`);
  if (isScalar(pair.key)) { pair.key.value = to; pair.key.type = undefined; }
  else pair.key = new Scalar(to);
}

/** Detach a subtree (with its comments) and attach it to another document at a path; returns the moved node. */
export function moveTo(src: Document, path: Path, target: Document, targetPath: Path): Node {
  const node = nodeAt(src, path) as Node;
  if (!node) throw new Error('moveTo: missing source');
  const pairInfo = pairAt(src, path);
  const keyComment = pairInfo && isScalar(pairInfo.pair.key) ? (pairInfo.pair.key as Scalar).commentBefore : undefined;
  removeAt(src, path);
  const cloned = node.clone ? (node.clone() as Node) : node;
  // E-02 fix: the comment above the moved entry's key moves too. Under a map it stays above the new key; at the
  // document root or in a sequence it goes before the node's own leading comment.
  const lead = (n: Node) => {
    if (!keyComment) return;
    const c = n as { commentBefore?: string | null };
    c.commentBefore = c.commentBefore ? `${keyComment}\n${c.commentBefore}` : keyComment;
  };
  if (targetPath.length === 0) { lead(cloned); target.contents = cloned as never; }
  else {
    const parent = nodeAt(target, targetPath.slice(0, -1));
    const last = targetPath[targetPath.length - 1]!;
    if (isMap(parent)) {
      const key = new Scalar(String(last));
      if (keyComment) key.commentBefore = keyComment;
      parent.items.push(new Pair(key, cloned));
    } else if (isSeq(parent)) { lead(cloned); (parent as YAMLSeq).items.splice(Number(last), 0, cloned); }
    else throw new Error('moveTo: no target container');
  }
  return cloned;
}

/** Rewrite a $ref scalar keeping its node (and style/comments). */
export function replaceRef(doc: Document, refPath: Path, newRef: string): void {
  const n = nodeAt(doc, refPath);
  if (!isScalar(n)) throw new Error('replaceRef: not a scalar');
  n.value = newRef;
}

/** Collect all comments with the identity of their owner (value path), for tests (TC-E02-11). */
export function commentOwners(doc: Document): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (n: unknown, path: Path) => {
    const c = n as { comment?: string | null; commentBefore?: string | null };
    if (c && c.commentBefore) out.set(`${c.commentBefore}`, JSON.stringify(path) + ':before');
    if (c && c.comment) out.set(`${c.comment}`, JSON.stringify(path) + ':after');
    if (isMap(n)) for (const p of n.items) {
      const pr = p as Pair;
      const k = keyOf(pr);
      const kc = pr.key as { commentBefore?: string | null; comment?: string | null };
      if (kc?.commentBefore) out.set(`${kc.commentBefore}`, JSON.stringify([...path, k]) + ':key-before');
      if (kc?.comment) out.set(`${kc.comment}`, JSON.stringify([...path, k]) + ':key-after');
      walk(pr.value, [...path, k]);
    }
    else if (isSeq(n)) n.items.forEach((x, i) => walk(x, [...path, i]));
  };
  walk(doc.contents, []);
  if (doc.comment) out.set(doc.comment, 'doc:after');
  return out;
}
