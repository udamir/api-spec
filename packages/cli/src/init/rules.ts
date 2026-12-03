/**
 * Rules `init` and `git install|doctor` report (AD §11.3 IT-001..IT-006, §8.2 IN-005, §12.5 IN-007; input validation of
 * AD §8.3 step 4 with the reference linting families RF and OA). Templates are fixed CLI text; API content (names,
 * pointers, versions) goes in typed finding fields.
 */
import { defineRule, type RuleDef } from '../report/index.ts';

const INPUT_ACTION = 'Fix the input contract, or re-run with the option the finding names.';

export const INIT_RULES: readonly RuleDef[] = [
  defineRule({
    id: 'IN-005',
    level: 'E',
    title: 'dialect',
    description:
      'The input version is not supported: Swagger 2.0, a missing or unknown `openapi` field, an untested patch with `--dialect-check strict`, a `jsonSchemaDialect` other than the 3.1 base dialect, or `--no-convert` with an input that is not OpenAPI 3.1.',
    fixability: 'manual',
    action: 'Convert the input first (Swagger 2.0: swagger2openapi), or re-run without --no-convert.',
    condition: 'config',
    templates: {
      'swagger-2': 'Swagger 2.0 input is not supported; convert it to OpenAPI 3.x first.',
      unknown: 'The input has no supported openapi version.',
      'untested-patch': 'The input uses an untested patch of a supported OpenAPI version.',
      'no-convert': 'The input is not OpenAPI 3.1 and --no-convert refuses conversion.',
      'json-schema-dialect': 'The input sets a jsonSchemaDialect other than the OpenAPI 3.1 base dialect.',
      'not-a-document': 'The input is not an OpenAPI document (a YAML or JSON object).',
    },
  }),
  defineRule({
    id: 'IN-007',
    level: 'E',
    title: 'git-setup',
    description:
      'The repository does not route tree files to the aspec merge driver (`.gitattributes` lacks the lines `aspec init` writes), or the driver is not installed in this clone.',
    fixability: 'manual',
    action: 'Restore the .gitattributes lines and run aspec git install.',
    templates: {
      attributes: '.gitattributes does not route the tree files to the aspec merge driver.',
      'driver-missing': 'The aspec merge driver is not configured in this clone.',
      'driver-failed': 'The configured aspec merge driver did not merge the test fixture.',
    },
  }),
  defineRule({
    id: 'RF-001',
    level: 'E',
    title: 'local-boundary',
    description:
      'An input reference is refused: a remote reference without --allow-remote, an absolute path, or a path that leaves the input boundary.',
    fixability: 'manual',
    action: 'Re-run with --allow-remote, or vendor the referenced file next to the input.',
    condition: 'config',
    templates: {
      remote: 'A remote reference is refused without --allow-remote.',
      boundary: 'A reference leaves the input boundary or is absolute.',
      'remote-failed': 'A remote reference could not be fetched.',
    },
  }),
  defineRule({
    id: 'RF-002',
    level: 'E',
    title: 'target-exists',
    description: 'A reference of the input does not resolve: the file or the pointer does not exist.',
    fixability: 'manual',
    action: INPUT_ACTION,
    condition: 'missing',
    templates: {
      'file-missing': 'The input file does not exist.',
      'target-missing': 'The reference target does not exist.',
      'root-reference': 'A schema reference names the whole document.',
    },
  }),
  defineRule({
    id: 'RF-005',
    level: 'W',
    title: 'reference-siblings',
    description:
      'OpenAPI 3.0 input: keywords next to `$ref` in a Schema Object. 3.0 ignores them; annotation siblings are kept (information), validation siblings are dropped unless --ref-siblings keep (warning).',
    fixability: 'manual',
    action: 'Re-run with --ref-siblings keep if the validation siblings were intended.',
    templates: {
      'annotation-kept': 'Annotation keywords next to $ref are kept.',
      'validation-dropped': 'Validation keywords next to $ref are dropped, because OpenAPI 3.0 ignores them.',
      'validation-kept': 'Validation keywords next to $ref are kept (--ref-siblings keep); they now apply.',
    },
  }),
  defineRule({
    id: 'RF-006',
    level: 'E',
    title: 'graph-integrity',
    description:
      'The bundled multi-file input differs from a direct dereference of the raw input (the bundler lost content), or a reference loop has no content.',
    fixability: 'manual',
    action: 'Report the input; bundle it with another tool and run init on the single file.',
    condition: 'internal',
    templates: {
      'bundle-loss': 'The bundled input differs from the raw input; init stops.',
      'cycle-without-content': 'A reference loop has no content.',
    },
  }),
  defineRule({
    id: 'OA-002',
    level: 'E',
    title: 'operation-id',
    description:
      'Operation ids must be unique (also after ASCII case folding) and fit the name budget, because they become file names.',
    fixability: 'manual',
    action: 'Name the operations with --operation-id <route>=<id>.',
    templates: {
      duplicate: 'Several operations have the same operationId.',
      'too-long': 'An operationId is longer than the file name budget.',
      'unknown-route': 'An --operation-id option names a route the input does not have.',
      'invalid-id': 'An operationId cannot be a file name.',
    },
  }),
  defineRule({
    id: 'IT-001',
    level: 'E',
    title: 'unplaceable-component',
    description: 'A non-schema component is not used by any operation and has no place in the tree.',
    fixability: 'manual',
    action: 'Re-run with --drop-unused, or make an operation use the component.',
    templates: { unused: 'A non-schema component is used by no operation.' },
  }),
  defineRule({
    id: 'IT-002',
    level: 'I',
    title: 'generated-operation-ids',
    description:
      'More than half of the operations had no operationId and got one from the resource rule; the generated ids are file names and client method names from now on.',
    fixability: 'manual',
    action: 'Review the generated ids; rename endpoints in a ticket if needed.',
    templates: { generated: '{count} of {total} operationIds were generated by the resource rule.' },
  }),
  defineRule({
    id: 'IT-003',
    level: 'E',
    title: 'unsupported-source-construct',
    description:
      'The input uses a version or construct the tree dialect cannot express. OpenAPI 3.2 input is not converted in this release.',
    fixability: 'manual',
    action: 'Keep the API outside aspec until 3.2 input is supported, or provide the contract as OpenAPI 3.1 or 3.0.',
    templates: { 'version-3.2': 'OpenAPI 3.2 input is not supported by this release.' },
  }),
  defineRule({
    id: 'IT-004',
    level: 'I',
    title: 'source-conversion',
    description: 'Summary of the conversion of the input to the tree dialect: source version and conversions by rule.',
    fixability: 'manual',
    action: 'None; review the conversions listed in the report.',
    templates: { converted: 'The input was converted to OpenAPI 3.1 with {count} conversion(s).' },
  }),
  defineRule({
    id: 'IT-005',
    level: 'I',
    title: 'placement-summary',
    description: 'Where an input component was placed: mode, reach, users, placement and the reason.',
    fixability: 'manual',
    action: 'None; compare modes with --dry-run before the init commit.',
    templates: { placement: 'Placement of an input component.' },
  }),
  defineRule({
    id: 'IT-006',
    level: 'E',
    title: 'tree-exists',
    description:
      'The repository already has a tree (manifest, root, inventory or files in a tree folder); init runs once and has no --force.',
    fixability: 'manual',
    action: 'Make changes through migrations; to redo an unmerged init, delete its files first.',
    condition: 'config',
    templates: { exists: 'The repository already has an aspec tree.' },
  }),
];
