/**
 * Sharing-mode rules (AD §4.5, §11.3): in isolated mode an endpoint references only error models (from error
 * responses), recursive files and its own copy files (`schemas/<Op><Name>.yaml`) in `schemas/` (IS-002); an error model is never reached from a request, a parameter
 * or a success response (IS-009); header parameters OpenAPI ignores or that carry credentials (IS-011).
 */
import { closures, type ResolvedEdge } from '../../graph/index.ts';
import { filesOfKind, type Manifest, type Tree } from '../../layout/index.ts';
import type { Finding } from '../../report/index.ts';
import { childPointer, getOr, getProp, isJsonObject, isString } from '../../util/index.ts';
import { treeFinding } from '../finding.ts';
import { endpointCopyFiles, errorModels, isErrorUse, recursiveFiles } from '../models.ts';
import { fileNodes } from '../nodes.ts';
import type { Stage, StageContext } from '../types.ts';

function endpointEdges(ctx: StageContext): readonly ResolvedEdge[] {
  const graph = ctx.graph();
  return filesOfKind(ctx.tree, 'endpoint').flatMap((file) => graph.outgoing.get(file.path) ?? []);
}

function edgeFinding(tree: Tree, edge: ResolvedEdge, rule: string, template: string): Finding {
  const related = [{ file: edge.target.file, role: 'target' }];
  return treeFinding(tree, rule, { template, file: edge.from, pointer: edge.pointer, actual: edge.ref, related });
}

function isolatedFindings(ctx: StageContext): Finding[] {
  if (ctx.manifest.sharing !== 'isolated') return [];
  const graph = ctx.graph();
  const errors = errorModels(ctx.tree, graph);
  const recursive = recursiveFiles(ctx.tree, graph);
  const copies = endpointCopyFiles(ctx.tree, graph);
  return endpointEdges(ctx).flatMap((edge) => {
    const target = edge.target.file;
    const own = copies.get(target) === edge.from;
    const allowed = own || recursive.has(target) || (errors.has(target) && isErrorUse(edge.use));
    const shared = ctx.tree.files.get(target)?.folder === 'schemas';
    return shared && !allowed ? [edgeFinding(ctx.tree, edge, 'IS-002', 'shared-schema')] : [];
  });
}

function errorUseFindings(ctx: StageContext): Finding[] {
  const graph = ctx.graph();
  const errors = errorModels(ctx.tree, graph);
  const reaches = closures(ctx.tree, graph);
  const endpoints = new Set(filesOfKind(ctx.tree, 'endpoint').map((file) => file.path));
  return endpointEdges(ctx).flatMap((edge) => {
    // a reference into another endpoint file is RV-015; that file's closure says nothing of the node it names
    if (isErrorUse(edge.use) || edge.use.direction === 'example' || endpoints.has(edge.target.file)) return [];
    const reached = [edge.target.file, ...getOr(reaches, edge.target.file, new Set<string>())];
    const model = reached.find((file) => errors.has(file));
    if (model === undefined) return [];
    const related = [{ file: model, role: 'error-model' }];
    return [
      treeFinding(ctx.tree, 'IS-009', {
        template: 'error-model-use',
        file: edge.from,
        pointer: edge.pointer,
        actual: edge.ref,
        related,
      }),
    ];
  });
}

const IGNORED_HEADERS: ReadonlySet<string> = new Set(['accept', 'authorization', 'content-type']);

function compile(pattern: string): RegExp | undefined {
  try {
    return new RegExp(pattern, 'iu');
  } catch {
    return undefined;
  }
}

function headerTemplate(name: string, patterns: readonly RegExp[]): string | undefined {
  if (IGNORED_HEADERS.has(name.toLowerCase())) return 'ignored';
  return patterns.some((pattern) => pattern.test(name)) ? 'credential' : undefined;
}

function headerFindings(tree: Tree, manifest: Manifest): Finding[] {
  const patterns = manifest.lint.credentialHeaderPatterns.flatMap((pattern) => compile(pattern) ?? []);
  return filesOfKind(tree, 'endpoint').flatMap((file) =>
    fileNodes(file).flatMap((node) => {
      const { value, context } = node;
      if (context.kind !== 'object' || context.type !== 'Parameter' || !isJsonObject(value)) return [];
      const name = getProp(value, 'name');
      if (getProp(value, 'in') !== 'header' || !isString(name)) return [];
      const template = headerTemplate(name, patterns);
      const pointer = childPointer(node.pointer, 'name');
      return template === undefined
        ? []
        : [treeFinding(tree, 'IS-011', { template, file: file.path, pointer, actual: name })];
    }),
  );
}

export const SHARING_STAGE: Stage = {
  id: 'sharing',
  rules: ['IS-002', 'IS-009', 'IS-011'],
  needs: [],
  mandatory: true,
  run: (ctx) => ({
    findings: [...isolatedFindings(ctx), ...errorUseFindings(ctx), ...headerFindings(ctx.tree, ctx.manifest)],
  }),
};
