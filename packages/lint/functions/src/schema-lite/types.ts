// The JSON Schema subset of Spectral's function `input` and `options` schemas. Types only.

/** A schema as `createRulesetFunction` declares it: draft 7 keywords, plus ajv-errors' `errorMessage`. */
export interface LiteSchema {
  readonly type?: string | readonly string[]
  readonly enum?: readonly unknown[]
  readonly anyOf?: readonly LiteNode[]
  readonly oneOf?: readonly LiteNode[]
  readonly maxLength?: number
  readonly minLength?: number
  readonly format?: string
  readonly minItems?: number
  readonly items?: LiteNode
  readonly minProperties?: number
  readonly required?: readonly string[]
  readonly additionalProperties?: LiteNode
  readonly properties?: Readonly<Record<string, LiteNode>>
  readonly patternProperties?: Readonly<Record<string, LiteNode>>
  readonly errorMessage?: string | Readonly<Record<string, string>>
}

export type LiteNode = LiteSchema | boolean

/** An Ajv 8 error object, as Ajv with `allErrors` and ajv-errors reports it. */
export interface LiteError {
  readonly keyword: string
  readonly instancePath: string
  readonly schemaPath: string
  readonly params: Readonly<Record<string, unknown>>
  readonly message: string
}
