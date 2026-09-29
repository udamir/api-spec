import { createRequire } from 'node:module';
import type { ValidateFunction } from 'ajv';

const require = createRequire(import.meta.url);
// ajv ships CJS; load the 2020-12 build through require for clean ESM interop.
const Ajv2020 = require('ajv/dist/2020.js') as { default: new (opts: object) => { compile(schema: object): ValidateFunction } };

export function compileSchema(schema: object): ValidateFunction {
  return new Ajv2020.default({ allErrors: true, strict: false }).compile(schema);
}
export type { ValidateFunction };
