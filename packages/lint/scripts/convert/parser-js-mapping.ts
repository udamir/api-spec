// parser-js rule → equivalent rules of Spectral 6.17.1's `spectral:asyncapi` (packages/rulesets/src/asyncapi).
// Rules missing here have no equivalent and stay parser-js-only (AsyncAPI 3 core rules, ids, custom formats).

export interface Mapping {
  /** The `spectral:asyncapi` rules enabled for the case; empty for a parser-js-only rule. */
  readonly spectral: readonly string[]
  /** `same`: same check under another name; `partial`: overlapping checks (other scope, given or version). */
  readonly equivalence: "same" | "partial" | "none"
  readonly note?: string
}

const same = (rule: string): Mapping => ({ spectral: [rule], equivalence: "same" })

export const MAPPING: Readonly<Record<string, Mapping>> = {
  "asyncapi-document-resolved": {
    spectral: ["asyncapi-schema", "asyncapi-3-document-resolved"],
    equivalence: "partial",
    note: "Spectral validates the resolved structure with asyncapi-schema for 2.x and asyncapi-3-document-resolved for 3.x",
  },
  "asyncapi-document-unresolved": {
    spectral: ["asyncapi-3-document-unresolved"],
    equivalence: "partial",
    note: "Spectral checks the unresolved structure of 3.x documents only",
  },
  "asyncapi-info-contact": same("asyncapi-info-contact"),
  "asyncapi-info-contact-properties": same("asyncapi-info-contact-properties"),
  "asyncapi-info-description": same("asyncapi-info-description"),
  "asyncapi-info-license": same("asyncapi-info-license"),
  "asyncapi-info-license-url": same("asyncapi-info-license-url"),
  "asyncapi-latest-version": same("asyncapi-latest-version"),
  "asyncapi-servers": same("asyncapi-servers"),
  "asyncapi-unused-component": {
    spectral: ["asyncapi-unused-components-schema", "asyncapi-unused-components-server"],
    equivalence: "partial",
    note: "Spectral reports unused component schemas and servers only; parser-js every component kind",
  },
  "asyncapi2-channel-no-empty-parameter": same("asyncapi-channel-no-empty-parameter"),
  "asyncapi2-channel-no-query-nor-fragment": same("asyncapi-channel-no-query-nor-fragment"),
  "asyncapi2-channel-no-trailing-slash": same("asyncapi-channel-no-trailing-slash"),
  "asyncapi2-channel-parameters": same("asyncapi-channel-parameters"),
  "asyncapi2-channel-servers": same("asyncapi-channel-servers"),
  "asyncapi2-message-examples": same("asyncapi-message-examples"),
  "asyncapi2-message-messageId-uniqueness": same("asyncapi-message-messageId-uniqueness"),
  "asyncapi2-operation-operationId": same("asyncapi-operation-operationId"),
  "asyncapi2-operation-operationId-uniqueness": same("asyncapi-operation-operationId-uniqueness"),
  "asyncapi2-operation-security": same("asyncapi-operation-security"),
  "asyncapi2-schema-default": {
    spectral: ["asyncapi-schema-default", "asyncapi-payload-default"],
    equivalence: "partial",
    note: "Spectral splits schema and payload defaults into two rules",
  },
  "asyncapi2-schema-examples": {
    spectral: ["asyncapi-schema-examples", "asyncapi-payload-examples"],
    equivalence: "partial",
    note: "Spectral splits schema and payload examples into two rules",
  },
  "asyncapi2-schemas": {
    spectral: ["asyncapi-payload", "asyncapi-payload-unsupported-schemaFormat"],
    equivalence: "partial",
    note: "parser-js validates payloads with its registered schema parsers; Spectral with the AsyncAPI schema object and a fixed list of schema formats",
  },
  "asyncapi2-server-no-empty-variable": same("asyncapi-server-no-empty-variable"),
  "asyncapi2-server-no-trailing-slash": same("asyncapi-server-no-trailing-slash"),
  "asyncapi2-server-security": same("asyncapi-server-security"),
  "asyncapi2-server-variables": same("asyncapi-server-variables"),
  "asyncapi2-tags": same("asyncapi-tags"),
  "asyncapi2-tags-uniqueness": same("asyncapi-tags-uniqueness"),
  "asyncapi3-channel-no-query-nor-fragment": same("asyncapi-3-channel-no-query-nor-fragment"),
  "asyncapi3-channel-servers": same("asyncapi-3-channel-servers"),
}
