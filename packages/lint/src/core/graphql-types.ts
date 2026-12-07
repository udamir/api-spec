// The GraphQL adapter's source facts (design chapter 16 §16.6.7, TR-42, stage TG): what the conversion of a GraphQL SDL
// schema to a GraphAPI document cannot represent (extensions, duplicates, `#` comments, description style, definition
// order, name-token ranges), given to rules as the SDL's syntax tree through `RuleContext.adapterFacts("graphapi")`.
// The node types are the subset of graphql-js 16's AST the GraphQL rules read, written structurally, so the rules do not
// depend on graphql-js. Types only.

/** A lexical token of the SDL (graphql-js `Token`): 1-based line and column, 0-based character offsets. */
export interface GqlToken {
  /** The token kind as graphql-js names it (`Name`, `@`, `Comment`, `String`, `BlockString`, `{`, …). */
  readonly kind: string
  readonly start: number
  readonly end: number
  readonly line: number
  readonly column: number
  readonly value: string
  readonly prev: GqlToken | null
  readonly next: GqlToken | null
}

/** Where a node is written: its character offsets and its first and last tokens. */
export interface GqlLocation {
  readonly start: number
  readonly end: number
  readonly startToken: GqlToken
  readonly endToken: GqlToken
}

/** Any node of the syntax tree. */
export interface GqlNode {
  /** The graphql-js `Kind` (`ObjectTypeDefinition`, `FieldDefinition`, `Name`, …). */
  readonly kind: string
  readonly loc?: GqlLocation | undefined
}

export interface GqlName extends GqlNode {
  readonly value: string
}

/** A value literal (`StringValue`, `IntValue`, `EnumValue`, `ListValue`, `ObjectValue`, `Variable`, …). */
export interface GqlValue extends GqlNode {
  readonly value?: string | boolean
  /** `StringValue`: written as a block string (`"""`). */
  readonly block?: boolean
  readonly values?: readonly GqlValue[]
  readonly fields?: readonly GqlObjectField[]
  readonly name?: GqlName
}

/** A field of an object value (`{ a: 1 }`). */
export interface GqlObjectField extends GqlNode {
  readonly name: GqlName
  readonly value: GqlValue
}

export interface GqlArgument extends GqlNode {
  readonly name: GqlName
  readonly value: GqlValue
}

/** A directive usage (`@deprecated(reason: "…")`). */
export interface GqlDirective extends GqlNode {
  readonly name: GqlName
  readonly arguments?: readonly GqlArgument[] | undefined
}

/** A named type reference (`User`). */
export interface GqlNamedType extends GqlNode {
  readonly kind: "NamedType"
  readonly name: GqlName
}

/** A list or non-null type reference (`[User]`, `User!`): the wrapped type. */
export interface GqlWrappingType extends GqlNode {
  readonly kind: "ListType" | "NonNullType"
  readonly type: GqlType
}

/** A type reference: `NamedType`, `ListType` or `NonNullType`. */
export type GqlType = GqlNamedType | GqlWrappingType

/** A string literal used as a description. */
export interface GqlDescription extends GqlNode {
  readonly value: string
  readonly block?: boolean | undefined
}

/** What definitions and their members share: a name, maybe a description and directive usages. */
export interface GqlNamed extends GqlNode {
  readonly name: GqlName
  readonly description?: GqlDescription | undefined
  readonly directives?: readonly GqlDirective[] | undefined
}

/** `InputValueDefinition`: an argument or an input object field. */
export interface GqlInputValue extends GqlNamed {
  readonly type: GqlType
  readonly defaultValue?: GqlValue | undefined
}

/** `FieldDefinition`. */
export interface GqlField extends GqlNamed {
  readonly type: GqlType
  readonly arguments?: readonly GqlInputValue[] | undefined
}

/** `EnumValueDefinition`. */
export type GqlEnumValue = GqlNamed

/** A named type definition or extension (object, interface, union, scalar, enum, input object). */
export interface GqlTypeDefinition extends GqlNamed {
  /** Object and interface fields; input object fields (`InputValueDefinition`). */
  readonly fields?: readonly (GqlField | GqlInputValue)[] | undefined
  readonly interfaces?: readonly GqlType[] | undefined
  readonly values?: readonly GqlEnumValue[] | undefined
  /** Union members. */
  readonly types?: readonly GqlType[] | undefined
}

/** `DirectiveDefinition`. */
export interface GqlDirectiveDefinition extends GqlNamed {
  readonly arguments?: readonly GqlInputValue[] | undefined
  readonly repeatable: boolean
  readonly locations: readonly GqlName[]
}

/** `OperationTypeDefinition` of a `schema` definition or extension (`query: Query`). */
export interface GqlOperationType extends GqlNode {
  readonly operation: string
  readonly type: GqlType
}

/** `SchemaDefinition` or `SchemaExtension`. */
export interface GqlSchemaDefinition extends GqlNode {
  readonly description?: GqlDescription | undefined
  readonly directives?: readonly GqlDirective[] | undefined
  readonly operationTypes?: readonly GqlOperationType[] | undefined
}

export interface GqlDocument extends GqlNode {
  readonly definitions: readonly GqlNode[]
}

/** A problem of a graphql-js validation rule: its message and the nodes it names. */
export interface GqlValidationError {
  readonly message: string
  /** Where graphql-js locates the problem (1-based line and column of its first node). */
  readonly line: number
  readonly column: number
}

/** The root operation type names of the schema the document builds (absent when the schema has none). */
export interface GqlRoots {
  readonly query?: string
  readonly mutation?: string
  readonly subscription?: string
}

/**
 * The source facts of a GraphQL SDL document (`ctx.adapterFacts("graphapi")`): its syntax tree with parents, nodes by
 * kind in document order, the GraphAPI path each node belongs to, the schema's root types and graphql-js's SDL
 * validation. Built once per document on first use and shared by every rule of the run.
 */
export interface GraphqlFacts {
  /** The SDL text. */
  readonly text: string
  readonly document: GqlDocument
  readonly roots: GqlRoots
  /** Names of the types the document references but does not define (the conversion gave them no component). */
  readonly unknownTypes: readonly string[]
  /** The lexical tokens of the text, comments included, from the start-of-file token to the end-of-file token. */
  tokens(): readonly GqlToken[]
  /** Every node of a graphql-js kind, in document order. */
  nodes(kind: string): readonly GqlNode[]
  /** The node a node is written in (undefined for the document). */
  parent(node: GqlNode): GqlNode | undefined
  /** The GraphAPI path of the closest node the GraphAPI document has for a node (the root for others). */
  pathOf(node: GqlNode): readonly (string | number)[]
  /** The deepest node whose range holds a character offset (ESLint's `getNodeByRangeIndex`). */
  nodeAt(offset: number): GqlNode | undefined
  /** The problems of one graphql-js SDL validation rule (`KnownTypeNamesRule`, …) on the document, computed once. */
  validate(rule: string): readonly GqlValidationError[]
}

/**
 * The adapter facts by API family (`RuleContext.adapterFacts`): a namespaced extension point (design §16.4.8), which a
 * format's adapter extends by declaration merging.
 */
export interface AdapterFacts {
  readonly graphapi: GraphqlFacts
}
