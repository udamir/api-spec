/**
 * Nodes of the normalized effective model (AD §16.3): a Merkle DAG. Every node carries the SHA-256 of its canonical form
 * (children by hash) and `src`, the JSON Pointer of the source node it was first built from. Equal subtrees share one
 * node (hash-consing), so a tree where every shared schema is copied per endpoint costs about as much as the shared
 * input. Maps hash in code-point key order, ordered maps (`properties`) and sequences in their order, sets sorted.
 */
import { createHash } from 'node:crypto';
import { canonicalJson, codePointCompare, objectFromEntries, sha256, type Json, type Sha256 } from '../util/index.ts';

/** The canonical table of a reference cycle: its members' content nodes and this member's index. */
export interface SccTable {
  readonly members: readonly ModelNode[];
  readonly index: number;
}

interface NodeBase {
  readonly hash: Sha256;
  /** Pointer of the source node in the document the model was built from */
  readonly src: string;
  /** Present on a member of a reference cycle */
  readonly scc?: SccTable;
}

export type ModelEntry = readonly [string, ModelNode];

export type ModelNode =
  | (NodeBase & { readonly t: 'leaf'; readonly value: Json })
  | (NodeBase & { readonly t: 'map' | 'omap'; readonly entries: readonly ModelEntry[] })
  | (NodeBase & { readonly t: 'seq' | 'set'; readonly items: readonly ModelNode[] })
  | (NodeBase & { readonly t: 'cycle'; readonly n: number });

/** Builds hashed nodes; equal hashes give the same node object. */
export class NodeFactory {
  readonly #interned = new Map<Sha256, ModelNode>();

  #finish(node: ModelNode): ModelNode {
    const hit = this.#interned.get(node.hash);
    if (hit !== undefined) return hit;
    this.#interned.set(node.hash, node);
    return node;
  }

  /** Incremental digest of a tag and parts, so huge maps never build one giant string. */
  static digest(tag: string, parts: Iterable<string>): Sha256 {
    const hash = createHash('sha256').update(tag);
    for (const part of parts) hash.update(part).update('\0');
    return hash.digest('hex');
  }

  leaf(value: Json, src: string): ModelNode {
    return this.#finish({ t: 'leaf', hash: sha256(`L${canonicalJson(value)}`), value, src });
  }

  /** A map; `ordered` keeps the entry order (protected order), otherwise entries are sorted by key. */
  map(entries: readonly ModelEntry[], src: string, ordered = false): ModelNode {
    const sorted = ordered ? entries : [...entries].sort(([a], [b]) => codePointCompare(a, b));
    const parts = sorted.flatMap(([key, node]) => [JSON.stringify(key), node.hash]);
    const t = ordered ? 'omap' : 'map';
    return this.#finish({ t, hash: NodeFactory.digest(ordered ? 'O' : 'M', parts), entries: sorted, src });
  }

  seq(items: readonly ModelNode[], src: string): ModelNode {
    return this.#finish({
      t: 'seq',
      hash: NodeFactory.digest(
        'Q',
        items.map((item) => item.hash),
      ),
      items,
      src,
    });
  }

  /** A set: element order is not significant. */
  set(items: readonly ModelNode[], src: string): ModelNode {
    const sorted = [...items].sort((a, b) => codePointCompare(a.hash, b.hash));
    return this.#finish({
      t: 'set',
      hash: NodeFactory.digest(
        'S',
        sorted.map((item) => item.hash),
      ),
      items: sorted,
      src,
    });
  }

  /** A reference to member `n` of the cycle table being built. */
  cycle(n: number, src: string): ModelNode {
    return this.#finish({ t: 'cycle', hash: sha256(`C${n}`), n, src });
  }

  /** A cycle member: its content node with the table it belongs to; the hash covers content, index and table. */
  member(
    content: ModelNode,
    table: { readonly members: readonly ModelNode[]; readonly hash: Sha256 },
    index: number,
  ): ModelNode {
    const hash = sha256(`Y${content.hash}|${index}|${table.hash}`);
    return this.#finish({ ...content, hash, scc: { members: table.members, index } });
  }
}

/** The child of a map node by key. */
export function childOf(node: ModelNode | undefined, key: string): ModelNode | undefined {
  if (node === undefined || (node.t !== 'map' && node.t !== 'omap')) return undefined;
  return node.entries.find(([name]) => name === key)?.[1];
}

/**
 * The node as plain JSON (ordered maps keep their order, cycles are `{"$cycle": n}`), limited in depth because shared
 * subtrees expand; deeper nodes are `{"$hash": …}`.
 */
export function materialize(node: ModelNode, depth = 64): Json {
  if (depth < 0) return { $hash: node.hash };
  if (node.t === 'leaf') return node.value;
  if (node.t === 'cycle') return { $cycle: node.n };
  if ('items' in node) return node.items.map((item) => materialize(item, depth - 1));
  return objectFromEntries(node.entries.map(([key, item]) => [key, materialize(item, depth - 1)]));
}
