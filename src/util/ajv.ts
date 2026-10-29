import { createRequire } from 'node:module';
import type { ValidateFunction } from 'ajv';

const require = createRequire(import.meta.url);
// ajv ships CJS; load the 2020-12 build through require for clean ESM interop.
const Ajv2020 = require('ajv/dist/2020.js') as { default: new (opts: object) => { compile(schema: object): ValidateFunction } };

export function compileSchema(schema: object): ValidateFunction {
  return new Ajv2020.default({ allErrors: true, strict: false }).compile(schema);
}
export type { ValidateFunction };

/** OpenAPI numeric formats are annotations for validation purposes; registered as no-ops so Ajv does not warn. */
const OAS_FORMATS = ['int32', 'int64', 'float', 'double', 'byte', 'binary', 'password'];

/**
 * One reusable 2020-12 instance for OpenAPI document schemas (added for the entity-model track N: example checks,
 * mock request validation): no logger output, OpenAPI formats known (as annotations), unknown keywords ignored.
 */
export function openApiAjv(): { compile(schema: object): ValidateFunction } {
  const ajv = new Ajv2020.default({ allErrors: true, strict: false, logger: false, validateFormats: false }) as unknown as { compile(schema: object): ValidateFunction; addFormat(n: string, f: boolean): void };
  for (const f of OAS_FORMATS) ajv.addFormat(f, true);
  return ajv;
}
