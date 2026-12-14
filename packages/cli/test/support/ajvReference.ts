/**
 * The Ajv-based validation the CLI ran before `@api-spec/jv` (Ajv is a devDependency): the oracle of the
 * differential tests and the baseline of the benchmarks. `compileJsonSchema` and `documentValidator` as they were in
 * `src/util/schema.ts` and `src/lint/validator.ts`.
 */
import { Ajv2020, type ErrorObject, type ValidateFunction } from 'ajv/dist/2020.js';
import { documentRef, type DocumentValidator, type ValueViolation } from '../../src/lint/validator.ts';
import {
  childPointer,
  isString,
  sortCodePoint,
  type JsonObject,
  type SchemaValidator,
  type SchemaViolation,
} from '../../src/util/index.ts';

const DOCUMENT_ID = 'https://aspec.invalid/assembled.json';

function schemaViolationOf(error: ErrorObject): SchemaViolation {
  const [member] = [error.params['additionalProperty'], error.params['missingProperty']].filter(isString);
  const pointer = member === undefined ? error.instancePath : childPointer(error.instancePath, member);
  return { pointer, keyword: error.keyword };
}

/** The Ajv `compileJsonSchema`: Ajv2020, strict, allErrors. */
export function ajvCompileJsonSchema(schema: JsonObject): SchemaValidator {
  const ajv = new Ajv2020({ strict: true, allErrors: true });
  const validate = ajv.compile(schema);
  return (value) => {
    if (validate(value)) return [];
    const seen = new Map<string, SchemaViolation>();
    for (const violation of (validate.errors ?? []).map(schemaViolationOf))
      seen.set(`${violation.pointer}\0${violation.keyword}`, violation);
    return sortCodePoint(seen.values(), (violation) => `${violation.pointer}\0${violation.keyword}`);
  };
}

function valueViolationOf(error: ErrorObject): ValueViolation {
  const missing: unknown = error.params['missingProperty'];
  return { pointer: error.instancePath, keyword: error.keyword, ...(isString(missing) ? { property: missing } : {}) };
}

function violationKey(violation: ValueViolation): string {
  return `${violation.pointer}\0${violation.keyword}\0${violation.property ?? ''}`;
}

function compile(ajv: Ajv2020, pointer: string): ValidateFunction | undefined {
  try {
    return ajv.compile({ $ref: documentRef(pointer) });
  } catch {
    return undefined;
  }
}

/** The Ajv `documentValidator`: Ajv2020 with the document added once, strict false, no meta or format checks. */
export function ajvDocumentValidator(document: JsonObject): DocumentValidator {
  const ajv = new Ajv2020({ strict: false, allErrors: true, validateSchema: false, validateFormats: false });
  ajv.addSchema(document, DOCUMENT_ID);
  const compiled = new Map<string, ValidateFunction | undefined>();
  return {
    validate(pointer, value) {
      if (!compiled.has(pointer)) compiled.set(pointer, compile(ajv, pointer));
      const validate = compiled.get(pointer);
      if (validate === undefined) return undefined;
      if (validate(value)) return [];
      const violations = (validate.errors ?? []).map(valueViolationOf);
      return sortCodePoint(
        new Map(violations.map((violation) => [violationKey(violation), violation])).values(),
        violationKey,
      );
    },
  };
}
