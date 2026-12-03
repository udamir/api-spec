/**
 * JSON Schema validation (AD §16.1, `util` row: Ajv setup). One configuration for every schema aspec ships (manifest,
 * migration): JSON Schema 2020-12, strict mode, all errors. Violations are typed: the instance pointer, the keyword and
 * the offending member name for `additionalProperties`; Ajv's English messages never reach a finding's message.
 */
import { Ajv2020 } from 'ajv/dist/2020.js';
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

/** Compiles a JSON Schema 2020-12 document; throws when the schema itself is invalid (a programming error). */
export function compileJsonSchema(schema: JsonObject): SchemaValidator {
  const ajv = new Ajv2020({ strict: true, allErrors: true });
  const validate = ajv.compile(schema);
  return (value) => {
    if (validate(value)) return [];
    /* v8 ignore next -- Ajv always sets errors when validation fails */
    const errors: readonly RawError[] = validate.errors ?? [];
    return unique(errors.map(violationOf));
  };
}
