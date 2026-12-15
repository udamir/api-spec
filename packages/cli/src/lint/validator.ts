/**
 * Validation of values against schemas of the assembled document (SC-013 defaults, EX-005 examples) with
 * `@api-spec/jv` and JSON Schema 2020-12, as a plain Ajv with the document added once: keywords next to `$ref` apply,
 * Unicode patterns, references on cycles followed, no meta-schema checks. A schema is addressed by its JSON Pointer, so
 * component references (`#/components/schemas/...`) resolve inside the document. OpenAPI keywords (`discriminator`,
 * `xml`, `example`), ajv-errors' `errorMessage` and formats are not validated; violations are typed (`pointer`,
 * `keyword`, and for `required` and `dependentRequired` the missing `property`), never the validator's English messages.
 */
import { DocumentValidator as JsonDocumentValidator, type AjvError } from '@api-spec/jv';
import {
  escapeSegment,
  formatPointer,
  getAtPointer,
  isString,
  parsePointer,
  sortCodePoint,
  type Json,
  type JsonObject,
} from '../util/index.ts';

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

function violationOf(error: AjvError): ValueViolation {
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

/** A validator over one assembled document. */
export function documentValidator(document: JsonObject): DocumentValidator {
  const jv = new JsonDocumentValidator(document, {
    dialect: 'draft2020-12',
    metaValidation: false,
    ignoreFormats: true,
    cycles: 'follow',
    refSiblings: true,
    unicodeRegExp: true,
    ignoreErrorMessage: true,
  });
  const nodes = new Map<string, ReturnType<JsonDocumentValidator['nodeAt']>>();
  const nodeAt = (pointer: string): ReturnType<JsonDocumentValidator['nodeAt']> => {
    if (!nodes.has(pointer)) {
      // a malformed pointer addresses the document itself, as its URI does (`documentRef`); Ajv cannot read a `null`
      const normalized = formatPointer(parsePointer(pointer) ?? []);
      nodes.set(pointer, getAtPointer(document, normalized) === null ? undefined : jv.nodeAt(normalized));
    }
    return nodes.get(pointer);
  };
  return {
    validate(pointer, value) {
      const node = nodeAt(pointer);
      if (node === undefined) return undefined;
      const outcome = jv.check(node, value, { allErrors: true });
      if (outcome === null) return [];
      if (!Array.isArray(outcome)) return undefined;
      const violations = outcome.map(violationOf);
      return sortCodePoint(
        new Map(violations.map((violation) => [violationKey(violation), violation])).values(),
        violationKey,
      );
    },
  };
}
