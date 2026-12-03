/**
 * Rules that more than one command module reports: `check` reports them on the tree and `init` on its input contract
 * (AD §11.3 RF and OA families, §8.3 step 4). The registry holds one definition per id, so they are defined once here,
 * with the templates of both reporters, and ship with the core rules every registry starts from.
 *
 * They raise no exit condition of their own (a finding, exit 1, as in `check`); `init` raises the configuration or
 * missing-prerequisite condition for its input refusals itself (`initConditions`).
 */
import { defineRule, type RuleDef } from './registry.ts';

export const SHARED_RULES: readonly RuleDef[] = [
  defineRule({
    id: 'OA-002',
    level: 'E',
    title: 'operation-id',
    description:
      'An operationId is missing, repeated (also after ASCII case folding), not URL-safe, or cannot be a file name. `check` reports it from the lint engine on the assembled document, mapped back to the tree file and line; `init` reports it on the input contract, because operation ids become file names.',
    fixability: 'manual',
    action: 'Correct the node in the migration; for init input, name the operations with --operation-id <route>=<id>.',
    templates: {
      engine: 'The assembled document breaks the OpenAPI rule {code}.',
      duplicate: 'Several operations have the same operationId.',
      'too-long': 'An operationId is longer than the file name budget.',
      'unknown-route': 'An --operation-id option names a route the input does not have.',
      'invalid-id': 'An operationId cannot be a file name.',
    },
  }),
  defineRule({
    id: 'RF-001',
    level: 'E',
    title: 'local-boundary',
    description:
      'A reference leaves its boundary. In the tree: a remote URI, an absolute path, or a path above the repository root. In an input contract (`init`): a remote reference without --allow-remote, an absolute path, or a path that leaves the input boundary.',
    fixability: 'manual',
    action:
      'Reference a tree file with a relative path in the migration; for init input, re-run with --allow-remote or vendor the referenced file next to the input.',
    templates: {
      remote: 'The reference is a remote URI.',
      absolute: 'The reference is an absolute path.',
      'outside-root': 'The reference leaves the repository root.',
      'remote-refused': 'A remote reference is refused without --allow-remote.',
      boundary: 'A reference leaves the input boundary or is absolute.',
      'remote-failed': 'A remote reference could not be fetched.',
    },
  }),
  defineRule({
    id: 'RF-002',
    level: 'E',
    title: 'target-exists',
    description:
      'A reference does not resolve: it names a file that does not exist (in the tree, or next to the input contract), a pointer that does not exist in its target, or a chain of references that leads back to itself without content.',
    fixability: 'manual',
    action:
      'Point the reference at an existing file and node in the migration; for init input, fix the input contract or re-run with the option the finding names.',
    templates: {
      'missing-file': 'The referenced file does not exist in the tree.',
      'missing-pointer': 'The referenced pointer does not exist in the target file.',
      'input-missing': 'The input file does not exist.',
      'target-missing': 'The reference target does not exist.',
      'root-reference': 'A schema reference names the whole document.',
      loop: 'The reference leads back to itself through references only: it has no content.',
    },
  }),
];
