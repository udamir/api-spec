import { describe, it, expect } from 'vitest';
import { Document, isMap, isScalar, isSeq, type Node, type Pair, type YAMLMap } from 'yaml';
import { parseYaml, toValue } from '../../src/yaml/parse.ts';
import { splitHeader, renderHeader } from '../../src/yaml/header.ts';
import { serializeDoc, serializeValue } from '../../src/yaml/serialize.ts';
import { insertAt, moveTo, nodeAt, removeAt, renameKey, replaceRef, setAt, type Path } from '../../src/yaml/edit.ts';
import { buildLinkGraph } from '../../src/layout/linkGraph.ts';
import { loadTree } from '../../src/layout/tree.ts';
import { MemoryStore } from '../../src/store/store.ts';
import type { LinkKind } from '../../src/yaml/header.ts';
import { sampleTreeFiles } from '../../test/harness/sampleTree.ts';
import { rootContextForKind } from '../../src/oas/context.ts';
import { classify } from '../../src/layout/tree.ts';
import { measure, note } from '../lib.ts';
import { rng } from '../E-01/gen.ts';

const E = 'E-02';

/** Every comment line with its owner: value path plus B (above the entry) or A (after the node). */
function owners(doc: Document): Map<string, string> {
  const out = new Map<string, string>();
  const add = (text: string | null | undefined, path: Path, rel: 'B' | 'A') => {
    if (!text) return;
    for (const line of text.split('\n')) if (line.trim()) out.set(line.trim(), `${JSON.stringify(path)}:${rel}`);
  };
  const walk = (n: unknown, path: Path) => {
    const c = n as { comment?: string | null; commentBefore?: string | null };
    if (c && typeof c === 'object') { add(c.commentBefore, path, 'B'); add(c.comment, path, 'A'); }
    if (isMap(n)) for (const it of n.items) {
      const p = it as Pair;
      const k = isScalar(p.key) ? String(p.key.value) : String(p.key);
      const kc = p.key as { commentBefore?: string | null; comment?: string | null };
      add(kc?.commentBefore, [...path, k], 'B');
      add(kc?.comment, [...path, k], 'A');
      walk(p.value, [...path, k]);
    } else if (isSeq(n)) n.items.forEach((x, i) => walk(x, [...path, i]));
  };
  walk(doc.contents, []);
  add(doc.comment, ['<doc>'], 'A');
  return out;
}

const header5 = '# Customer of an order\n\n# apispectree:derived ../../v1GetVipOrder/schemas/V1GetVipOrderCustomer.yaml\n# apispectree:copy ../../v1ListOrders/schemas/V1ListOrdersCustomer.yaml\n# apispectree:copy ../../v1CreateOrder/schemas/V1CreateOrderCustomer.yaml\n';

describe('E-02 link headers and comment-preserving edits', () => {
  it('TC-E02-01 header with link lines only round-trips byte-identical', () => {
    const text = '# apispectree:copy-of ../../v1GetOrder/schemas/V1GetOrderCustomer.yaml\n# apispectree:copy ../../a/schemas/A.yaml\n# apispectree:derived ../../b/schemas/B.yaml\ntype: object\n';
    const { header, body } = splitHeader(text);
    expect(header.links.map((l) => l.kind)).toEqual(['copy-of', 'copy', 'derived']);
    expect(header.comments).toEqual([]);
    expect(body).toBe('type: object\n');
    const p = parseYaml(text);
    expect(serializeDoc(p.doc, 'Schema', p.header)).toBe(text);
  });

  it('TC-E02-02 ordinary comments stay first, links are reordered canonically, blank lines dropped', () => {
    const text = '# Title comment\n\n# apispectree:derived ./D.yaml\n# a second ordinary comment\n# apispectree:copy-of ./O.yaml\n\ntype: string\n';
    const p = parseYaml(text);
    expect(p.header.comments).toEqual(['# Title comment', '# a second ordinary comment']);
    const out = serializeDoc(p.doc, 'Schema', p.header);
    expect(out).toBe('# Title comment\n# a second ordinary comment\n# apispectree:copy-of ./O.yaml\n# apispectree:derived ./D.yaml\ntype: string\n');
    note(E, 'Header serialization drops blank lines inside the header and writes ordinary comments before link lines (DD §6.3.6); an ordinary comment written between link lines therefore moves above them. Accepted: link lines are data, their position among comments carries no meaning.');
  });

  it('TC-E02-03 link lines in random order are written in canonical order', () => {
    const lines: { kind: LinkKind; target: string }[] = [
      { kind: 'derived', target: './z/D2.yaml' }, { kind: 'copy', target: './b/C2.yaml' }, { kind: 'derived', target: './a/D1.yaml' }, { kind: 'copy', target: './a/C1.yaml' }, { kind: 'copy-of', target: './O.yaml' },
    ];
    const r = rng(3);
    const expected = '# apispectree:copy-of ./O.yaml\n# apispectree:copy ./a/C1.yaml\n# apispectree:copy ./b/C2.yaml\n# apispectree:derived ./a/D1.yaml\n# apispectree:derived ./z/D2.yaml\n';
    for (let i = 0; i < 50; i++) {
      const sh = [...lines].sort(() => r() - 0.5);
      const text = sh.map((l) => `# apispectree:${l.kind} ${l.target}`).join('\n') + '\ntype: string\n';
      const p = parseYaml(text);
      expect(serializeDoc(p.doc, 'Schema', p.header)).toBe(expected + 'type: string\n');
      expect(renderHeader({ comments: [], links: sh })).toBe(expected);
    }
  });

  it('TC-E02-04 malformed and unknown apispectree lines are recorded for IS-013', async () => {
    const text = '# apispectree:copyof ./X.yaml\n# apispectree:copy-of\n# apispectree:foo x\n# apispectree:copy-of ./a.yaml ./b.yaml\ntype: string\n';
    const p = parseYaml(text);
    expect(p.header.links).toEqual([]);
    expect(p.header.malformed.map((m) => m.line)).toEqual([1, 2, 3, 4]);
    expect(serializeDoc(p.doc, 'Schema', p.header)).toBe(text);
    const files = { ...sampleTreeFiles(), 'api/shared/types/Weird.yaml': text };
    const g = buildLinkGraph(await loadTree(new MemoryStore(files)));
    expect(g.problems.filter((x) => x.kind === 'malformed').map((x) => x.line)).toEqual([1, 2, 3, 4]);
  });

  it('TC-E02-05 ranges after a 5-line header point to the right lines', () => {
    const text = header5 + 'type: object\nproperties:\n  a:\n    type: string\n  a:\n    type: integer\n';
    const p = parseYaml(text);
    expect(p.lineOffset).toBe(5);
    expect(p.header.links.map((l) => l.line)).toEqual([3, 4, 5]);
    const dup = p.diagnostics.find((d) => d.rule === 'IN-002')!;
    expect(dup.range!.startLine).toBe(10);
    expect(dup.related![0]!.startLine).toBe(8);
    const ok = parseYaml(header5 + 'type: object\nmaxLength: 3\n');
    const n = nodeAt(ok.doc, ['maxLength']) as Node;
    expect(ok.rangeOf(n)).toMatchObject({ startLine: 7, startCol: 12 });
  });

  it('TC-E02-06 insertAt into properties at position 2 keeps the comment above original key 3', () => {
    const text = 'type: object\nproperties:\n  # first\n  a:\n    type: string\n  b:\n    type: string\n  # above c\n  c:\n    type: string\n';
    const p = parseYaml(text);
    insertAt(p.doc, ['properties'], 'n', { type: 'integer' }, 2);
    const out = serializeDoc(p.doc, 'Schema');
    const v = toValue(parseYaml(out)) as { properties: object };
    expect(Object.keys(v.properties)).toEqual(['a', 'b', 'n', 'c']);
    const lines = out.split('\n');
    expect(lines[lines.indexOf('  c:') - 1]).toBe('  # above c');
    expect(lines[lines.indexOf('  a:') - 1]).toBe('  # first');
    // insertion at position 0 goes below the comment of the (previously) first key? No: the comment belongs to `a`.
    const q = parseYaml(text);
    insertAt(q.doc, ['properties'], 'z0', { type: 'string' }, 0);
    const out2 = serializeDoc(q.doc, 'Schema').split('\n');
    expect(out2[out2.indexOf('  a:') - 1]).toBe('  # first');
    expect(out2[out2.indexOf('  z0:') - 1]).toBe('properties:');
    note(E, 'Parser fix (src/yaml/parse.ts attachLeadingComments): eemeli/yaml attaches a comment above the first entry of a nested block map or sequence to the collection, not to the entry, so insertion at position 0, removal of the first key and key ordering left the comment on the wrong entry. It is now moved to the first entry at parse time (output bytes unchanged).');
  });

  it('TC-E02-07 removeAt removes the key with its comments and leaves neighbours untouched', () => {
    const text = 'type: object\nproperties:\n  # above a\n  a:\n    type: string # trail a\n  # above b\n  b:\n    type: string # trail b\n  # above c\n  c:\n    type: string # trail c\n';
    for (const k of ['a', 'b', 'c']) {
      const p = parseYaml(text);
      removeAt(p.doc, ['properties', k]);
      const out = serializeDoc(p.doc, 'Schema');
      expect(out).not.toContain(`above ${k}`);
      expect(out).not.toContain(`trail ${k}`);
      for (const other of ['a', 'b', 'c'].filter((x) => x !== k)) {
        const lines = out.split('\n');
        expect(lines[lines.indexOf(`  ${other}:`) - 1]).toBe(`  # above ${other}`);
        expect(out).toContain(`type: string # trail ${other}`);
      }
    }
  });

  it('TC-E02-08 renameKey keeps value and comments with the renamed pair', () => {
    const p = parseYaml('type: object\nproperties:\n  # above a\n  a:\n    type: string # trail a\n  b:\n    type: string\n');
    renameKey(p.doc, ['properties'], 'a', 'renamed');
    const out = serializeDoc(p.doc, 'Schema');
    expect(out).toBe('type: object\nproperties:\n  # above a\n  renamed:\n    type: string # trail a\n  b:\n    type: string\n');
  });

  it('TC-E02-09 moveTo moves a nested schema with its comments into a new document', () => {
    const p = parseYaml('type: object\nproperties:\n  # above addr\n  addr:\n    # above street\n    type: object\n    properties:\n      street:\n        type: string # trail street\n  b:\n    type: string\n');
    const target = new Document({});
    moveTo(p.doc, ['properties', 'addr'], target, []);
    const moved = serializeDoc(target, 'Schema');
    expect(moved).toBe('# above addr\n# above street\ntype: object\nproperties:\n  street:\n    type: string # trail street\n');
    const src = serializeDoc(p.doc, 'Schema');
    expect(src).not.toContain('above');
    expect(src).not.toContain('street');
    note(E, 'Edit fix (src/yaml/edit.ts moveTo): the comment above the moved key was dropped whenever the moved node had its own leading comment; both are now kept. Serializer fix: a root-level leading comment (after moveTo into a new document) becomes an ordinary header comment instead of `--- # ...`.');
  });

  it('TC-E02-10 replaceRef keeps the scalar style of quoted and plain references', () => {
    const p = parseYaml('a:\n  $ref: "./A.yaml"\nb:\n  $ref: ./B.yaml\n');
    replaceRef(p.doc, ['a', '$ref'], '../x/A2.yaml');
    replaceRef(p.doc, ['b', '$ref'], '../x/B2.yaml');
    expect(p.doc.toString()).toBe('a:\n  $ref: "../x/A2.yaml"\nb:\n  $ref: ../x/B2.yaml\n');
    expect(serializeDoc(p.doc, 'Opaque')).toBe('a:\n  $ref: ../x/A2.yaml\nb:\n  $ref: ../x/B2.yaml\n');
    note(E, 'replaceRef keeps the node and its style on the AST, but the canonical serializer resets every scalar style, so style preservation only matters for non-canonical intermediate output.');
  });

  it('TC-E02-11 50 random primitives over 200 seeds keep every surviving comment on its owner', () => {
    let steps = 0;
    let checks = 0;
    let headerMoves = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const r = rng(seed * 7919);
      const pick = <T>(a: T[]): T => a[Math.floor(r() * a.length)]!;
      // fixture: nested maps with unique comments above keys and after scalar values
      let cid = 0;
      const lines: string[] = ['type: object', 'properties:'];
      for (let i = 0; i < 6; i++) {
        lines.push(`  # c${cid++} above p${i}`, `  p${i}:`);
        lines.push(`    # c${cid++} above p${i}.type`, `    type: object # c${cid++} after p${i}.type`);
        lines.push(`    description: text ${i} # c${cid++} after p${i}.description`);
        lines.push('    properties:');
        for (let j = 0; j < 3; j++) {
          lines.push(`      # c${cid++} above p${i}.q${j}`, `      q${j}:`, `        $ref: ./Q${i}${j}.yaml # c${cid++} after ref`, `        # c${cid++} above max`, `        maxLength: ${j + 1}`);
        }
      }
      const p = parseYaml(lines.join('\n') + '\n');
      expect(p.ok).toBe(true);
      const doc = p.doc;
      const model = owners(doc);
      const mapPaths = (): Path[] => {
        const out: Path[] = [];
        const walk = (n: unknown, path: Path) => {
          if (isMap(n)) { out.push(path); for (const it of n.items) { const pr = it as Pair; walk(pr.value, [...path, String((pr.key as { value: unknown }).value)]); } }
        };
        walk(doc.contents, []);
        return out;
      };
      const keysOf = (path: Path) => (nodeAt(doc, path) as YAMLMap).items.map((x) => String(((x as Pair).key as { value: unknown }).value));
      const under = (own: string, path: Path) => {
        const pp = JSON.parse(own.slice(0, own.lastIndexOf(':'))) as Path;
        return pp.length >= path.length && path.every((s, i) => String(pp[i]) === String(s));
      };
      const retarget = (from: Path, to: Path) => {
        for (const [c, own] of [...model]) {
          if (!under(own, from)) continue;
          const pp = JSON.parse(own.slice(0, own.lastIndexOf(':'))) as Path;
          model.set(c, `${JSON.stringify([...to, ...pp.slice(from.length)])}${own.slice(own.lastIndexOf(':'))}`);
        }
      };
      let fresh = 0;
      for (let s = 0; s < 50; s++) {
        const maps = mapPaths().filter((m) => keysOf(m).length > 0);
        if (!maps.length) break;
        const m = pick(maps);
        const k = pick(keysOf(m));
        const path = [...m, k];
        const op = pick(['set', 'insert', 'remove', 'rename', 'move', 'ref']);
        const target = nodeAt(doc, path);
        if (op === 'set') {
          setAt(doc, path, isScalar(target) ? `v${fresh++}` : { type: 'string' });
          if (!isScalar(target)) for (const [c, own] of [...model]) if (under(own, path) && !own.startsWith(`${JSON.stringify(path)}:`)) model.delete(c);
        } else if (op === 'insert') {
          insertAt(doc, m, `n${fresh++}`, { type: 'integer' }, Math.floor(r() * (keysOf(m).length + 1)));
        } else if (op === 'remove') {
          removeAt(doc, path);
          for (const [c, own] of [...model]) if (under(own, path)) model.delete(c);
        } else if (op === 'rename') {
          const to = `r${fresh++}`;
          renameKey(doc, m, k, to);
          retarget(path, [...m, to]);
        } else if (op === 'move') {
          const dests = mapPaths().filter((d) => !(d.length >= path.length && path.every((x, i) => String(d[i]) === String(x))));
          if (!dests.length) continue;
          const d = pick(dests);
          const to = [...d, `m${fresh++}`];
          moveTo(doc, path, doc, to);
          retarget(path, to);
        } else {
          const refs = mapPaths().filter((x) => isScalar(nodeAt(doc, [...x, '$ref'])));
          if (!refs.length) continue;
          replaceRef(doc, [...pick(refs), '$ref'], `./R${fresh++}.yaml`);
        }
        steps++;
        expect(owners(doc), `seed ${seed} step ${s} ${op} ${JSON.stringify(path)}`).toEqual(model);
        checks++;
      }
      // canonical serialization reorders map keys but keeps every comment on its owner
      const out = serializeDoc(doc, 'Schema');
      const re = parseYaml(out);
      const after = owners(re.doc);
      // a comment above the first key of the root map is part of the textual header on re-parse (DD §6.3.6)
      const firstKey = isMap(re.doc.contents) && re.doc.contents.items.length ? String(((re.doc.contents.items[0] as Pair).key as { value: unknown }).value) : undefined;
      for (const c of re.header.comments) { after.set(c.replace(/^#\s?/, '').trim(), `${JSON.stringify([firstKey])}:B`); headerMoves++; }
      expect(after, `seed ${seed} after serialize`).toEqual(model);
    }
    measure(E, 'commentOwner.steps', steps);
    if (headerMoves) note(E, `Limitation: a comment above the first key of a file's root map is indistinguishable from the textual header, so after serialize and re-parse it becomes a header comment (${headerMoves} occurrences in TC-E02-11). Its printed position is unchanged.`);
    measure(E, 'commentOwner.stability', checks === steps ? 1 : checks / steps);
  });

  it('TC-E02-12 link graph detects each IS-013 condition with the right kind', async () => {
    const base = sampleTreeFiles();
    const sch = (links: { kind: LinkKind; target: string }[], v: object = { type: 'object', properties: { a: { type: 'string' } } }) => serializeValue(v, 'Schema', { links });
    const L = 'api/operations/v1ListOrders/schemas/';
    const G = 'api/operations/v1GetOrder/schemas/';
    const C = 'api/operations/v1CreateOrder/schemas/';
    const cases: { name: string; kind: string; files: Record<string, string>; extra?: string[] }[] = [
      { name: 'missing target', kind: 'missing-target', files: { [`${L}V1ListOrdersNote.yaml`]: sch([{ kind: 'copy-of', target: '../../v1GetOrder/schemas/Missing.yaml' }]) } },
      { name: 'unpaired copy-of', kind: 'unpaired-outgoing', files: { [`${L}V1ListOrdersNote.yaml`]: sch([{ kind: 'copy-of', target: '../../v1GetOrder/schemas/V1GetOrderResponse.yaml' }]) } },
      { name: 'unpaired copy', kind: 'unpaired-incoming', files: { [`${G}V1GetOrderResponse.yaml`]: sch([{ kind: 'copy', target: '../../v1ListOrders/schemas/V1ListOrdersResponse.yaml' }]) } },
      {
        name: 'copy with copy lines', kind: 'copy-with-copies', files: {
          // chain: V1ListOrdersCustomer is a copy of the origin and also declares a copy of its own
          [`${L}V1ListOrdersCustomer.yaml`]: sch([{ kind: 'copy-of', target: '../../v1CreateOrder/schemas/V1CreateOrderCustomer.yaml' }, { kind: 'copy', target: './V1ListOrdersBuyer.yaml' }]),
          [`${L}V1ListOrdersBuyer.yaml`]: sch([{ kind: 'copy-of', target: './V1ListOrdersCustomer.yaml' }]),
        },
      },
      {
        name: 'origin with copy-of', kind: 'origin-with-copy-of', extra: ['unpaired-outgoing'], files: {
          // the origin V1CreateOrderCustomer gets a copy-of line of its own (paired), and a copier links to it without a back line
          [`${C}V1CreateOrderCustomer.yaml`]: sch([{ kind: 'copy-of', target: '../../../exports/LegacyAuditRecord.yaml' }]),
          'api/exports/LegacyAuditRecord.yaml': sch([{ kind: 'copy', target: '../operations/v1CreateOrder/schemas/V1CreateOrderCustomer.yaml' }]),
          [`${G}V1GetOrderCustomer.yaml`]: sch([{ kind: 'copy-of', target: '../../v1CreateOrder/schemas/V1CreateOrderCustomer.yaml' }]),
          [`${L}V1ListOrdersCustomer.yaml`]: sch([]),
        },
      },
      {
        name: 'two outgoing links', kind: 'two-outgoing', files: {
          [`${L}V1ListOrdersNote.yaml`]: sch([{ kind: 'copy-of', target: '../../v1GetOrder/schemas/V1GetOrderResponse.yaml' }, { kind: 'derived-from', target: '../../../shared/errors/Error.yaml' }]),
          [`${G}V1GetOrderResponse.yaml`]: sch([{ kind: 'copy', target: '../../v1ListOrders/schemas/V1ListOrdersNote.yaml' }]),
          'api/shared/errors/Error.yaml': sch([{ kind: 'derived', target: '../../operations/v1ListOrders/schemas/V1ListOrdersNote.yaml' }]),
        },
      },
      {
        name: 'derived-from a local non-origin', kind: 'wrong-target-kind', files: {
          [`${L}V1ListOrdersNote.yaml`]: sch([{ kind: 'derived-from', target: '../../v1GetOrder/schemas/V1GetOrderResponse.yaml' }]),
          [`${G}V1GetOrderResponse.yaml`]: sch([{ kind: 'derived', target: '../../v1ListOrders/schemas/V1ListOrdersNote.yaml' }]),
        },
      },
    ];
    for (const c of cases) {
      const g = buildLinkGraph(await loadTree(new MemoryStore({ ...base, ...c.files })));
      const kinds = g.problems.map((p) => p.kind).sort();
      expect(kinds, c.name).toEqual([c.kind, ...(c.extra ?? [])].sort());
    }
    note(E, 'HLD §2.7 / DD §6.4.5 list "a copy with copy lines" and "an origin with copy-of" separately, but in paired form they are the same chain (a file with both a copy-of line and copy lines). The link graph now reports it once as copy-with-copies; origin-with-copy-of remains for an origin that has copy-of and receives copy-of links it does not declare (then the copier also gets unpaired-outgoing). Link graph fix: derived-from to a local schema that is not a copy-group origin is now wrong-target-kind (it was accepted).');
  });

  it('TC-E02-13 a valid star with 1 origin, 3 copies and 1 derived gives one group and no problems', async () => {
    const base = sampleTreeFiles();
    const sch = (links: { kind: LinkKind; target: string }[]) => serializeValue({ type: 'object', properties: { name: { type: 'string' } } }, 'Schema', { links });
    const files = {
      ...base,
      'api/operations/v1CreateOrder/schemas/V1CreateOrderCustomer.yaml': sch([
        { kind: 'copy', target: '../../v1GetOrder/schemas/V1GetOrderCustomer.yaml' },
        { kind: 'copy', target: '../../v1ListOrders/schemas/V1ListOrdersCustomer.yaml' },
        { kind: 'copy', target: '../../onOrderCreated/schemas/OnOrderCreatedCustomer.yaml' },
        { kind: 'derived', target: '../../v1ListOrders/schemas/V1ListOrdersVipCustomer.yaml' },
      ]),
      'api/operations/onOrderCreated/schemas/OnOrderCreatedCustomer.yaml': sch([{ kind: 'copy-of', target: '../../v1CreateOrder/schemas/V1CreateOrderCustomer.yaml' }]),
      'api/operations/v1ListOrders/schemas/V1ListOrdersVipCustomer.yaml': sch([{ kind: 'derived-from', target: '../../v1CreateOrder/schemas/V1CreateOrderCustomer.yaml' }]),
    };
    const g = buildLinkGraph(await loadTree(new MemoryStore(files)));
    expect(g.problems).toEqual([]);
    expect(g.groups.size).toBe(1);
    const grp = g.groups.get('api/operations/v1CreateOrder/schemas/V1CreateOrderCustomer.yaml')!;
    expect(grp.members).toHaveLength(3);
    expect(grp.derived).toEqual(['api/operations/v1ListOrders/schemas/V1ListOrdersVipCustomer.yaml']);
  });

  it('TC-E02-14 untouched files parse and serialize byte-identical', () => {
    const files: Record<string, string> = { ...sampleTreeFiles() };
    files['api/extra/commented.yaml'] = '# Ordinary header\n# apispectree:copy-of ./O.yaml\ntype: object # trailing\n# above required\nrequired:\n  # above first\n  - a\n  - b # trail b\nproperties:\n  # above a\n  a:\n    description: |\n      Multi\n      line\n    type: string\n';
    let n = 0;
    for (const [path, text] of Object.entries(files)) {
      if (path === 'apispectree.yaml') continue;
      const kind = path === 'api/extra/commented.yaml' ? 'local-schema' : classify(path.slice(4), 'templates').kind;
      const p = parseYaml(text);
      expect(p.ok, path).toBe(true);
      expect(serializeDoc(p.doc, rootContextForKind(kind), p.header), path).toBe(text);
      n++;
    }
    measure(E, 'untouched.files', n);
  });
});
