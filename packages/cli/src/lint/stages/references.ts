/**
 * Reference rules: every `$ref` and discriminator mapping is a relative file reference with a
 * JSON Pointer fragment that exists in its target (RF-001, RF-002, RF-004); a reference into a model file names its
 * current version (RV-001); references follow the direction `api → schemas → types` without cycles (RV-015); no
 * `$defs` and no link `operationRef` (RF-004); no chain of `$ref`-only nodes leads back to itself (RF-002 `loop`: it has
 * no content, and the lint engine's resolver and the bundle cannot follow it).
 */
import { directionFindings, referenceLoops, type Edge, type RefGraph, type ResolvedEdge } from '../../graph/index.ts';
import type { Tree, TreeFile } from '../../layout/index.ts';
import type { Finding, FindingInput } from '../../report/index.ts';
import { splitReference } from '../../revision/index.ts';
import { childPointer, getAtPointer, getProp, isJsonObject } from '../../util/index.ts';
import { treeFinding } from '../finding.ts';
import { fileNodes, parsedFiles, schemaNodes } from '../nodes.ts';
import type { Stage } from '../types.ts';

type At = Pick<FindingInput, 'template'> & { readonly rule: string };

const PROBLEMS: Readonly<Record<string, At>> = {
  remote: { rule: 'RF-001', template: 'remote' },
  absolute: { rule: 'RF-001', template: 'absolute' },
  'outside-root': { rule: 'RF-001', template: 'outside-root' },
  'missing-file': { rule: 'RF-002', template: 'missing-file' },
};

/** The RF-004 template of a reference that has no file part or a fragment that is not a pointer. */
function formOf(ref: string): At {
  const { path, fragment = '' } = splitReference(ref);
  if (fragment !== '' && !fragment.startsWith('/')) return { rule: 'RF-004', template: 'plain-name' };
  if (path !== '') return { rule: 'RF-004', template: 'malformed' };
  return { rule: 'RF-004', template: fragment.startsWith('/components/') ? 'components-pointer' : 'same-file' };
}

function edgeFinding(tree: Tree, edge: Edge, at: At, extra: Partial<FindingInput> = {}): Finding {
  return treeFinding(tree, at.rule, {
    template: at.template,
    file: edge.from,
    pointer: edge.pointer,
    actual: edge.ref,
    ...extra,
  });
}

function versionProblem(edge: ResolvedEdge, version: string, schemaTarget: boolean): At | undefined {
  if (edge.target.version === undefined) return { rule: 'RV-001', template: 'no-version' };
  if (edge.target.version !== version) return { rule: 'RV-001', template: 'stale-version' };
  return schemaTarget && edge.target.rest !== '' ? { rule: 'RV-001', template: 'schema-fragment' } : undefined;
}

function versionFinding(tree: Tree, edge: ResolvedEdge, target: TreeFile): Finding[] {
  const { model } = target;
  /* v8 ignore next -- only model files reach this function */
  if (model === undefined) return [];
  const related = [{ file: target.path, role: 'target' }];
  const missing = getAtPointer(model.content, edge.target.rest) === undefined;
  const at = versionProblem(edge, model.version, target.kind === 'schema-model' && !missing);
  return [
    ...(at === undefined ? [] : [edgeFinding(tree, edge, at, { expected: model.version, related })]),
    ...(missing ? [edgeFinding(tree, edge, { rule: 'RF-002', template: 'missing-pointer' }, { related })] : []),
  ];
}

function targetFindings(tree: Tree, edge: ResolvedEdge): Finding[] {
  const target = tree.files.get(edge.target.file);
  if (target === undefined || !target.parsed) return [];
  if (target.model !== undefined) return versionFinding(tree, edge, target);
  if (getAtPointer(target.value, edge.target.pointer) !== undefined) return [];
  const related = [{ file: target.path, role: 'target' }];
  return [edgeFinding(tree, edge, { rule: 'RF-002', template: 'missing-pointer' }, { related })];
}

function referenceFindings(tree: Tree, edge: Edge): Finding[] {
  if (edge.target !== undefined) return targetFindings(tree, { ...edge, target: edge.target });
  /* v8 ignore next -- an edge without a target always has a problem */
  const problem = edge.problem ?? 'malformed';
  return [edgeFinding(tree, edge, PROBLEMS[problem] ?? formOf(edge.ref))];
}

function formFindings(tree: Tree, file: TreeFile): Finding[] {
  const defs = schemaNodes(file).flatMap((node) =>
    getProp(node.value, '$defs') === undefined
      ? []
      : [
          treeFinding(tree, 'RF-004', {
            template: 'defs',
            file: file.path,
            pointer: childPointer(node.pointer, '$defs'),
          }),
        ],
  );
  const links = fileNodes(file).flatMap((node) =>
    node.context.kind === 'object' &&
    node.context.type === 'Link' &&
    isJsonObject(node.value) &&
    getProp(node.value, 'operationRef') !== undefined
      ? [
          treeFinding(tree, 'RF-004', {
            template: 'operation-ref',
            file: file.path,
            pointer: childPointer(node.pointer, 'operationRef'),
          }),
        ]
      : [],
  );
  return [...defs, ...links];
}

/** RF-002 `loop` once per reference loop, at its smallest member, the other members related. */
function loopFindings(tree: Tree, graph: RefGraph): Finding[] {
  return referenceLoops(graph).map((loop) =>
    edgeFinding(
      tree,
      loop.first,
      { rule: 'RF-002', template: 'loop' },
      { related: loop.edges.slice(1).map((edge) => ({ file: edge.from, pointer: edge.pointer, role: 'loop-member' })) },
    ),
  );
}

export const REFERENCES_STAGE: Stage = {
  id: 'references',
  rules: ['RF-001', 'RF-002', 'RF-004', 'RV-001', 'RV-015'],
  needs: [],
  mandatory: true,
  run(ctx) {
    const { tree } = ctx;
    const graph = ctx.graph();
    const findings = [
      ...graph.edges.flatMap((edge) => referenceFindings(tree, edge)),
      ...loopFindings(tree, graph),
      ...parsedFiles(tree).flatMap((file) => formFindings(tree, file)),
      ...directionFindings(tree, graph),
    ];
    return { findings };
  },
};
