/**
 * JSON Schema validation (`@api-spec/jv`, Ajv-identical errors). One configuration for every schema aspec ships
 * (manifest, migration): a plain Ajv (`presets.ajv`: meta-schema check, Unicode patterns), JSON Schema 2020-12, all
 * errors. Strict mode is a unit test of the shipped schemas. Violations are typed: the instance pointer, the keyword
 * and the offending member name for `additionalProperties`; the validator's English messages never reach a finding's
 * message.
 */
import { SchemaValidator as JsonSchemaValidator, presets, type StandaloneCheck } from '@api-spec/jv';
import { sortCodePoint } from './canon.ts';
import { isString, type JsonObject } from './guards.ts';
import { childPointer } from './pointer.ts';

/** One schema violation: where (instance JSON Pointer) and which keyword failed. */
export interface SchemaViolation {
  /** JSON Pointer of the failing instance node; for an unknown member, the member itself */
  readonly pointer: string;
  /** The failing keyword (`type`, `required`, `additionalProperties`, `pattern`, …) */
  readonly keyword: string;
}

/** A compiled validator: the violations of a value, sorted by pointer then keyword (empty when valid). */
export type SchemaValidator = (value: unknown) => readonly SchemaViolation[];

interface RawError {
  readonly instancePath: string;
  readonly keyword: string;
  readonly params: Readonly<Record<string, unknown>>;
}

function violationOf(error: RawError): SchemaViolation {
  const [member] = [error.params['additionalProperty'], error.params['missingProperty']].filter(isString);
  const pointer = member === undefined ? error.instancePath : childPointer(error.instancePath, member);
  return { pointer, keyword: error.keyword };
}

function unique(violations: readonly SchemaViolation[]): SchemaViolation[] {
  const seen = new Map<string, SchemaViolation>();
  for (const violation of violations) seen.set(`${violation.pointer}\0${violation.keyword}`, violation);
  return sortCodePoint(seen.values(), (violation) => `${violation.pointer}\0${violation.keyword}`);
}

const CHECK: StandaloneCheck = { dialect: 'draft2020-12', allErrors: true };

/** Compiles a JSON Schema 2020-12 document; throws when the schema itself is invalid (a programming error). */
export function compileJsonSchema(schema: JsonObject): SchemaValidator {
  const validator = new JsonSchemaValidator(presets.ajv);
  const first = validator.check(schema, null, CHECK);
  if (typeof first === 'object' && first !== null && !Array.isArray(first)) throw new Error(first.message);
  return (value) => {
    const errors = validator.check(schema, value, CHECK);
    return Array.isArray(errors) ? unique(errors.map(violationOf)) : [];
  };
}
