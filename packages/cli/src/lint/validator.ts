/**
 * Validation of values against schemas of the assembled document (SC-013 defaults, EX-005 examples) with Ajv and JSON
 * Schema 2020-12. The document is added once; a schema is addressed by its JSON Pointer, so component references
 * (`#/components/schemas/...`) resolve inside it. OpenAPI keywords (`discriminator`, `xml`, `example`) and formats are
 * not validated; violations are typed (`pointer`, `keyword`, and for `required` and `dependentRequired` the missing
 * `property`), never Ajv's English messages.
 */
import { Ajv2020, type ErrorObject, type ValidateFunction } from 'ajv/dist/2020.js';
import { escapeSegment, isString, parsePointer, sortCodePoint, type Json, type JsonObject } from '../util/index.ts';

const DOCUMENT_ID = 'https://aspec.invalid/assembled.json';

/** A violation of a value: the instance pointer, the keyword and, for a missing member, its name. */
export interface ValueViolation {
  readonly pointer: string;
  readonly keyword: string;
  /** The missing property of a `required` or `dependentRequired` violation */
  readonly property?: string;
}

export interface DocumentValidator {
  /** Violations of `value` against the schema at `pointer` of the document; `undefined` when it does not compile */
  validate(pointer: string, value: Json): readonly ValueViolation[] | undefined;
}

function violationOf(error: ErrorObject): ValueViolation {
  const missing: unknown = error.params['missingProperty'];
  return {
    pointer: error.instancePath,
    keyword: error.keyword,
    ...(isString(missing) ? { property: missing } : {}),
  };
}

function violationKey(violation: ValueViolation): string {
  return `${violation.pointer}\0${violation.keyword}\0${violation.property ?? ''}`;
}

/** The URI of a document pointer (segments escaped, then percent-encoded). */
export function documentRef(pointer: string): string {
  const segments = parsePointer(pointer) ?? [];
  return `${DOCUMENT_ID}#${segments.map((segment) => `/${encodeURIComponent(escapeSegment(segment))}`).join('')}`;
}

function compile(ajv: Ajv2020, pointer: string): ValidateFunction | undefined {
  try {
    return ajv.compile({ $ref: documentRef(pointer) });
  } catch {
    return undefined;
  }
}

/** A validator over one assembled document. */
export function documentValidator(document: JsonObject): DocumentValidator {
  const ajv = new Ajv2020({ strict: false, allErrors: true, validateSchema: false, validateFormats: false });
  ajv.addSchema(document, DOCUMENT_ID);
  const compiled = new Map<string, ValidateFunction | undefined>();
  return {
    validate(pointer, value) {
      if (!compiled.has(pointer)) compiled.set(pointer, compile(ajv, pointer));
      const validate = compiled.get(pointer);
      if (validate === undefined) return undefined;
      if (validate(value)) return [];
      /* v8 ignore next -- Ajv always sets errors when validation fails */
      const errors = validate.errors ?? [];
      const violations = errors.map(violationOf);
      return sortCodePoint(
        new Map(violations.map((violation) => [violationKey(violation), violation])).values(),
        violationKey,
      );
    },
  };
}
