// The presets of the core parameters: the values that make either validator behave as a given engine. This module and
// the example presets (examples/presets.ts) are the only places that name the engines; the validators read parameters.

import { SCHEMA_DEFAULTS, type CoreParameters } from "./parameters.ts"

/** The core parameters of the engines jv reproduces, to spread into the options of either validator. */
export interface CorePresets {
  /**
   * A plain Ajv 8.20.0 instance with ajv-formats 2.1.1 and without ajv-errors (the `Ajv` class: draft-07 by default):
   * its own meta-schema only, checked on the first compile, boolean schemas, duplicate `$id`s rejected, Unicode
   * patterns, `$ref` siblings applied, cycles followed, missing references reported, `errorMessage` not a keyword.
   */
  readonly ajv: Readonly<Required<Omit<CoreParameters, "multipleOfPrecision">>>
  /**
   * Spectral 6.17.1's `schema` function instances (the defaults of `SchemaValidator`): draft-07 by default with
   * draft-06 and draft-04 known, meta-schema checked on the first compile, no Unicode patterns, `$ref` siblings
   * applied, cycles followed, missing references reported (unless the rule is resolved), `errorMessage` with allErrors.
   */
  readonly spectral: Readonly<Required<Omit<CoreParameters, "multipleOfPrecision">>>
}

const { multipleOfPrecision: _schemaPrecision, ...spectral } = SCHEMA_DEFAULTS

/** The core parameter values of Ajv and of Spectral's `schema` function (`CorePresets`). Frozen. */
export const presets: CorePresets = Object.freeze({
  ajv: Object.freeze({
    ...spectral,
    isolatedMetaSchemas: true,
    acceptBooleanRoot: true,
    duplicateIdError: true,
    unicodeRegExp: true,
    ignoreErrorMessage: true,
  }),
  spectral: Object.freeze({ ...spectral }),
})
