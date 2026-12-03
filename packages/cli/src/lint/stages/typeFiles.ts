/**
 * `types/` files (AD §4.2, §11.3): an enum file is a pure enum — one scalar type (optionally with `null`, then `null`
 * is a value), the values and annotations (IS-003); a simple type is one scalar type with validation and annotation
 * keywords only (IS-010). Files that are not types at all are RV-014 `not-type` (reported by the parse stage).
 */
import type { Tree, TreeFile } from '../../layout/index.ts';
import type { Finding } from '../../report/index.ts';
import { childPointer, getProp, isJsonArray, isJsonObject, isString, type JsonObject } from '../../util/index.ts';
import { treeFinding } from '../finding.ts';
import type { Stage } from '../types.ts';

const ANNOTATION_KEYS = ['title', 'description', 'default', 'deprecated', 'examples', '$comment'];
const ENUM_KEYS: ReadonlySet<string> = new Set([...ANNOTATION_KEYS, 'type', 'enum', 'oneOf']);
const SIMPLE_KEYS: ReadonlySet<string> = new Set([
  ...ANNOTATION_KEYS,
  'type',
  'format',
  'pattern',
  'minLength',
  'maxLength',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  'const',
  'readOnly',
  'writeOnly',
  'contentEncoding',
  'contentMediaType',
]);

function isEnum(content: JsonObject): boolean {
  return getProp(content, 'enum') !== undefined || getProp(content, 'oneOf') !== undefined;
}

function typeNames(content: JsonObject): readonly string[] {
  const type = getProp(content, 'type');
  if (isString(type)) return [type];
  return isJsonArray(type) ? type.filter(isString) : [];
}

function enumTemplates(content: JsonObject): { readonly template: string; readonly pointer: string }[] {
  const types = typeNames(content);
  const values = getProp(content, 'enum');
  const nonNull = types.filter((type) => type !== 'null');
  const out = [];
  if (nonNull.length > 1) out.push({ template: 'enum-type', pointer: '/type' });
  if (types.includes('null') && isJsonArray(values) && !values.includes(null))
    out.push({ template: 'nullable-without-null', pointer: '/enum' });
  return out;
}

function fileFindings(tree: Tree, file: TreeFile): Finding[] {
  const content = file.content;
  if (!isJsonObject(content) || file.model === undefined) return [];
  const enumFile = isEnum(content);
  const rule = enumFile ? 'IS-003' : 'IS-010';
  const allowed = enumFile ? ENUM_KEYS : SIMPLE_KEYS;
  const at = (template: string, pointer: string): Finding =>
    treeFinding(tree, rule, { template, file: file.path, pointer: `${file.contentPointer}${pointer}` });
  const keys = Object.keys(content).filter((key) => !allowed.has(key) && !key.startsWith('x-'));
  return [
    ...keys.map((key) => at('keyword-not-allowed', childPointer('', key))),
    ...(enumFile ? enumTemplates(content).map((item) => at(item.template, item.pointer)) : []),
  ];
}

function isTypeFile(tree: Tree, file: TreeFile): boolean {
  const notType = tree.findings.some((finding) => finding.rule === 'RV-014' && finding.location.file === file.path);
  return file.folder === 'types' && file.kind === 'schema-model' && file.parsed && !notType;
}

export const TYPE_FILES_STAGE: Stage = {
  id: 'type-files',
  rules: ['IS-003', 'IS-010'],
  needs: [],
  mandatory: true,
  run: (ctx) => ({
    findings: [...ctx.tree.files.values()]
      .filter((file) => isTypeFile(ctx.tree, file))
      .flatMap((file) => fileFindings(ctx.tree, file)),
  }),
};
