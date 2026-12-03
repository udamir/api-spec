// Cases of the third-party suites whose results differ from Spectral 6.17.1's, with the cause. None comes from the
// ruleset load: each is a request for another package, a deviation already decided, or a limit of the fixture.

const QUERY =
  "query: @fast-lint/query rejects a jsonpath-plus expression Spectral accepts (`^` followed by more steps, an unquoted bracket member, a trailing `.`)"
const CONTEXT =
  "engine: the custom function reads Spectral internals the function context does not provide (`document.parserResult`, `documentInventory.graph.nodes`)"
const NESTED =
  "engine: the function returns a result path holding an array; Spectral stringifies the segment, the engine reports a rule error"
const REFS =
  "resolver: a reference Spectral resolves (or its noop resolver leaves alone) is an invalid-ref here (D-06 root, `resolver: none` not reproducible)"
const STATE =
  "fixture: the upstream test changes the rule or relies on module state in ways the fixture does not record"
const ORDER =
  "engine: the same results in another order, or other match paths, for this source-less document (not from the ruleset load)"
export const CYCLES =
  "resolver: circular references are cut where json-ref-resolver keeps them (D-09), so the rule's `$ref` checks see other nodes"

export const KNOWN: Readonly<Record<string, string>> = {
  "spectral-owasp-ruleset/owasp:api1:2023-no-numeric-ids#0": QUERY,
  "spectral-owasp-ruleset/owasp:api1:2023-no-numeric-ids#1": QUERY,
  "spectral-owasp-ruleset/owasp:api1:2023-no-numeric-ids#2": QUERY,
  "spectral-owasp-ruleset/owasp:api1:2023-no-numeric-ids#3": QUERY,
  "apisyouwonthate-style-guide/api-health-format#0": QUERY,
  "apisyouwonthate-style-guide/api-health-format#1": QUERY,
  "apisyouwonthate-style-guide/api-health-format#2": QUERY,
  "apisyouwonthate-style-guide/api-home-get#0": QUERY,
  "apisyouwonthate-style-guide/api-home-get#1": QUERY,
  "apisyouwonthate-style-guide/no-numeric-ids#0": QUERY,
  "apisyouwonthate-style-guide/no-numeric-ids#1": QUERY,
  "ibm-openapi-validator/api-symmetry/Spectral rule: ibm-api-symmetry \u203a Should not yield errors \u203a clean spec":
    CONTEXT,
  "ibm-openapi-validator/api-symmetry/Spectral rule: ibm-api-symmetry \u203a Should not yield errors \u203a summary schema is compliant":
    CONTEXT,
  "ibm-openapi-validator/api-symmetry/Spectral rule: ibm-api-symmetry \u203a Should not yield errors \u203a summary/canonical schema would not be compliant but on non-resource-oriented path":
    CONTEXT,
  "ibm-openapi-validator/api-symmetry/Spectral rule: ibm-api-symmetry \u203a Should not yield errors \u203a canonical schema is composed, prototype schema is not but is compliant":
    CONTEXT,
  "ibm-openapi-validator/api-symmetry/Spectral rule: ibm-api-symmetry \u203a Should not yield errors \u203a prototype schema is composed and is compliant, canonical schema is not composed":
    CONTEXT,
  "ibm-openapi-validator/api-symmetry/Spectral rule: ibm-api-symmetry \u203a Should not yield errors \u203a schemas dont define properties directly - prototype is compliant":
    CONTEXT,
  "ibm-openapi-validator/api-symmetry/Spectral rule: ibm-api-symmetry \u203a Should not yield errors \u203a prototype schema graph fragment with writeOnly properties is compliant":
    CONTEXT,
  "ibm-openapi-validator/api-symmetry/Spectral rule: ibm-api-symmetry \u203a Should not yield errors \u203a prototype schema is compliant with canonical version of nested reference schema":
    CONTEXT,
  "ibm-openapi-validator/api-symmetry/Spectral rule: ibm-api-symmetry \u203a Should not yield errors \u203a prototype schema is compliant with canonical version of reference schema nested in composed schema":
    CONTEXT,
  "ibm-openapi-validator/api-symmetry/Spectral rule: ibm-api-symmetry \u203a Should not yield errors \u203a patch schema with complex, composed structure is compliant":
    CONTEXT,
  "ibm-openapi-validator/api-symmetry/Spectral rule: ibm-api-symmetry \u203a Should not yield errors \u203a complicated and composed patch schema is compliant":
    CONTEXT,
  "ibm-openapi-validator/api-symmetry/Spectral rule: ibm-api-symmetry \u203a Should not yield errors \u203a schemas using allOf are compliant":
    CONTEXT,
  "ibm-openapi-validator/api-symmetry/Spectral rule: ibm-api-symmetry \u203a Should not yield errors \u203a complex prototype schema with multiple, nested reference schemas is compliant":
    CONTEXT,
  "ibm-openapi-validator/api-symmetry/Spectral rule: ibm-api-symmetry \u203a Should not yield errors \u203a prototype schema with nested additionalProperties is compliant":
    CONTEXT,
  "ibm-openapi-validator/api-symmetry/Spectral rule: ibm-api-symmetry \u203a Should not yield errors \u203a prototype schema with nested patternProperties is compliant":
    CONTEXT,
  "ibm-openapi-validator/api-symmetry/Spectral rule: ibm-api-symmetry \u203a Should not yield errors \u203a prototype schema for composed canonical with nested dictionary is compliant":
    CONTEXT,
  "ibm-openapi-validator/api-symmetry/Spectral rule: ibm-api-symmetry \u203a Should not yield errors \u203a prototype schema with nested dictionary containing graph fragment model variant":
    CONTEXT,
  "ibm-openapi-validator/api-symmetry/Spectral rule: ibm-api-symmetry \u203a Should not yield errors \u203a prototype schema is identical to canonical schema (no omitted properties)":
    CONTEXT,
  "ibm-openapi-validator/api-symmetry/Spectral rule: ibm-api-symmetry \u203a Should not yield errors \u203a prototype schema is identical to canonical - properties nested in oneOf":
    CONTEXT,
  "ibm-openapi-validator/api-symmetry/Spectral rule: ibm-api-symmetry \u203a Should not yield errors \u203a prototype schema is identical to canonical but defines writeOnly properties":
    CONTEXT,
  "ibm-openapi-validator/api-symmetry/Spectral rule: ibm-api-symmetry \u203a Should not yield errors \u203a patch schema is identical to canonical schema":
    CONTEXT,
  "ibm-openapi-validator/api-symmetry/Spectral rule: ibm-api-symmetry \u203a Should not yield errors \u203a canonical schema contains nested reference to reference schema":
    CONTEXT,
  "ibm-openapi-validator/api-symmetry/Spectral rule: ibm-api-symmetry \u203a Should yield errors \u203a summary schema has property not defined on canonical":
    CONTEXT,
  "ibm-openapi-validator/api-symmetry/Spectral rule: ibm-api-symmetry \u203a Should yield errors \u203a summary schema with allOf defines property not on canonical":
    CONTEXT,
  "ibm-openapi-validator/api-symmetry/Spectral rule: ibm-api-symmetry \u203a Should yield errors \u203a summary schema is not compliant - schema nested in array":
    CONTEXT,
  "ibm-openapi-validator/api-symmetry/Spectral rule: ibm-api-symmetry \u203a Should yield errors \u203a summary schema is not compliant - arrays with different types":
    CONTEXT,
  "ibm-openapi-validator/api-symmetry/Spectral rule: ibm-api-symmetry \u203a Should yield errors \u203a prototype schema with oneOf is not compliant":
    CONTEXT,
  "ibm-openapi-validator/api-symmetry/Spectral rule: ibm-api-symmetry \u203a Should yield errors \u203a prototype schema defines property that exists in canonical but uses wrong type":
    CONTEXT,
  "ibm-openapi-validator/api-symmetry/Spectral rule: ibm-api-symmetry \u203a Should yield errors \u203a prototype schema defines writeOnly properties but is not compliant":
    CONTEXT,
  "ibm-openapi-validator/api-symmetry/Spectral rule: ibm-api-symmetry \u203a Should yield errors \u203a complicated and composed patch schema is not compliant":
    CONTEXT,
  "ibm-openapi-validator/api-symmetry/Spectral rule: ibm-api-symmetry \u203a Should yield errors \u203a patch schema defines a nested property that does not exist on canonical":
    CONTEXT,
  "ibm-openapi-validator/api-symmetry/Spectral rule: ibm-api-symmetry \u203a Should yield errors \u203a canonical schema has additional properties, prototype is still not compliant":
    CONTEXT,
  "ibm-openapi-validator/api-symmetry/Spectral rule: ibm-api-symmetry \u203a Should yield errors \u203a prototype schema has additional properties - not compliant":
    CONTEXT,
  "ibm-openapi-validator/api-symmetry/Spectral rule: ibm-api-symmetry \u203a Should yield errors \u203a prototype schema is a completely different type":
    CONTEXT,
  "ibm-openapi-validator/api-symmetry/Spectral rule: ibm-api-symmetry \u203a Should yield errors \u203a prototype schema has nested dictionary not included in canonical":
    CONTEXT,
  "ibm-openapi-validator/api-symmetry/Spectral rule: ibm-api-symmetry \u203a Should yield errors \u203a canonical schema has pattern properties align with type of prototype properties - still not compliant":
    CONTEXT,
  "ibm-openapi-validator/api-symmetry/Spectral rule: ibm-api-symmetry \u203a Should yield errors \u203a prototype schema has pattern properties - not compliant (3.1)":
    CONTEXT,
  "ibm-openapi-validator/collection-array-property/Spectral rule: ibm-collection-array-property \u203a Should not yield errors \u203a Clean spec":
    CONTEXT,
  "ibm-openapi-validator/collection-array-property/Spectral rule: ibm-collection-array-property \u203a Should not yield errors \u203a list operation response is a binary file download (not a collection)":
    CONTEXT,
  "ibm-openapi-validator/collection-array-property/Spectral rule: ibm-collection-array-property \u203a Should not yield errors \u203a would normally warn but path contains quote character, which throws off spectral":
    CONTEXT,
  "ibm-openapi-validator/collection-array-property/Spectral rule: ibm-collection-array-property \u203a Should yield errors \u203a array property with incorrect name":
    CONTEXT,
  "ibm-openapi-validator/collection-array-property/Spectral rule: ibm-collection-array-property \u203a Should yield errors \u203a correctly named property not an array":
    CONTEXT,
  "ibm-openapi-validator/content-contains-schema/Spectral rule: ibm-content-contains-schema \u203a should error when a parameters content field is missing a schema field":
    ORDER,
  "ibm-openapi-validator/content-contains-schema/Spectral rule: ibm-content-contains-schema \u203a should error when a responses content field is missing a schema field":
    ORDER,
  "ibm-openapi-validator/no-operation-requestbody/Spectral rule: ibm-no-operation-requestbody \u203a Should yield errors \u203a DELETE operation w/requestBody":
    STATE,
  "ibm-openapi-validator/no-operation-requestbody/Spectral rule: ibm-no-operation-requestbody \u203a Should yield errors \u203a GET operation w/requestBody":
    STATE,
  "ibm-openapi-validator/no-operation-requestbody/Spectral rule: ibm-no-operation-requestbody \u203a Should yield errors \u203a HEAD operation w/requestBody":
    STATE,
  "ibm-openapi-validator/no-operation-requestbody/Spectral rule: ibm-no-operation-requestbody \u203a Should yield errors \u203a OPTIONS operation w/requestBody":
    STATE,
  "ibm-openapi-validator/operationid-naming-convention/Spectral rule: ibm-operation-id-naming-convention \u203a Should yield errors \u203a no path param, get":
    STATE,
  "ibm-openapi-validator/operationid-naming-convention/Spectral rule: ibm-operation-id-naming-convention \u203a Should yield errors \u203a path ends with path param, get":
    STATE,
  "ibm-openapi-validator/operationid-naming-convention/Spectral rule: ibm-operation-id-naming-convention \u203a Should yield errors \u203a path has multiple path params, get":
    STATE,
  "ibm-openapi-validator/operationid-naming-convention/Spectral rule: ibm-operation-id-naming-convention \u203a Should yield errors \u203a no path param, post":
    STATE,
  "ibm-openapi-validator/operationid-naming-convention/Spectral rule: ibm-operation-id-naming-convention \u203a Should yield errors \u203a path ends with path param, post":
    STATE,
  "ibm-openapi-validator/operationid-naming-convention/Spectral rule: ibm-operation-id-naming-convention \u203a Should yield errors \u203a path ends with path param, patch":
    STATE,
  "ibm-openapi-validator/operationid-naming-convention/Spectral rule: ibm-operation-id-naming-convention \u203a Should yield errors \u203a path ends with path param, put":
    STATE,
  "ibm-openapi-validator/operationid-naming-convention/Spectral rule: ibm-operation-id-naming-convention \u203a Should yield errors \u203a no path param, put":
    STATE,
  "ibm-openapi-validator/operationid-naming-convention/Spectral rule: ibm-operation-id-naming-convention \u203a Should yield errors \u203a path has single path param not at end, put":
    STATE,
  "ibm-openapi-validator/operationid-naming-convention/Spectral rule: ibm-operation-id-naming-convention \u203a Should yield errors \u203a path has multiple path params, put":
    STATE,
  "ibm-openapi-validator/operationid-naming-convention/Spectral rule: ibm-operation-id-naming-convention \u203a Should yield errors \u203a path ends with path param, delete":
    STATE,
  "ibm-openapi-validator/operationid-naming-convention/Spectral rule: ibm-operation-id-naming-convention \u203a Should yield errors \u203a path has single path param not at end, delete":
    STATE,
  "ibm-openapi-validator/operationid-naming-convention/Spectral rule: ibm-operation-id-naming-convention \u203a Should yield errors \u203a path has multiple path params, delete":
    STATE,
  "ibm-openapi-validator/property-consistent-name-and-type/Spectral rule: ibm-property-consistent-name-and-type \u203a Should yield errors \u203a should error if two properties have the same name but different types":
    ORDER,
  "ibm-openapi-validator/property-consistent-name-and-type/Spectral rule: ibm-property-consistent-name-and-type \u203a Should yield errors \u203a should only flag first inconsistent property once and should flag all that follow":
    ORDER,
  "ibm-openapi-validator/resource-response-consistency/Spectral rule: ibm-resource-response-consistency \u203a Should not yield errors \u203a Clean spec":
    CONTEXT,
  "ibm-openapi-validator/resource-response-consistency/Spectral rule: ibm-resource-response-consistency \u203a Should not yield errors \u203a 202 create response does not need to match canonical schema":
    CONTEXT,
  "ibm-openapi-validator/resource-response-consistency/Spectral rule: ibm-resource-response-consistency \u203a Should not yield errors \u203a create operation defines no responses":
    CONTEXT,
  "ibm-openapi-validator/resource-response-consistency/Spectral rule: ibm-resource-response-consistency \u203a Should not yield errors \u203a create operation defines no success codes":
    CONTEXT,
  "ibm-openapi-validator/resource-response-consistency/Spectral rule: ibm-resource-response-consistency \u203a Should not yield errors \u203a create operation defines no success response content":
    CONTEXT,
  "ibm-openapi-validator/resource-response-consistency/Spectral rule: ibm-resource-response-consistency \u203a Should not yield errors \u203a create operation defines no JSON response content":
    CONTEXT,
  "ibm-openapi-validator/resource-response-consistency/Spectral rule: ibm-resource-response-consistency \u203a Should not yield errors \u203a create operation defines no schema for JSON response content":
    CONTEXT,
  "ibm-openapi-validator/resource-response-consistency/Spectral rule: ibm-resource-response-consistency \u203a Should not yield errors \u203a PUT request on generic, non-collection path returns canonical schema":
    CONTEXT,
  "ibm-openapi-validator/resource-response-consistency/Spectral rule: ibm-resource-response-consistency \u203a Should not yield errors \u203a PUT request on collection path returns collection schema":
    CONTEXT,
  "ibm-openapi-validator/resource-response-consistency/Spectral rule: ibm-resource-response-consistency \u203a Should yield errors \u203a 200 create request that does not return canonical schema":
    CONTEXT,
  "ibm-openapi-validator/resource-response-consistency/Spectral rule: ibm-resource-response-consistency \u203a Should yield errors \u203a 201 create request that does not return canonical schema":
    CONTEXT,
  "ibm-openapi-validator/resource-response-consistency/Spectral rule: ibm-resource-response-consistency \u203a Should yield errors \u203a warns for all JSON content schemas on create that do not match canonical schema":
    CONTEXT,
  "ibm-openapi-validator/resource-response-consistency/Spectral rule: ibm-resource-response-consistency \u203a Should yield errors \u203a warns for both 200 and 201 responses on create that do not match the canonical schema":
    CONTEXT,
  "ibm-openapi-validator/resource-response-consistency/Spectral rule: ibm-resource-response-consistency \u203a Should yield errors \u203a 200 PUT request that does not return canonical schema":
    CONTEXT,
  "ibm-openapi-validator/resource-response-consistency/Spectral rule: ibm-resource-response-consistency \u203a Should yield errors \u203a 200 PATCH request that does not return canonical schema":
    CONTEXT,
  "ibm-openapi-validator/resource-response-consistency/Spectral rule: ibm-resource-response-consistency \u203a Should yield errors \u203a Specific JSON content on GET request is found for comparison":
    CONTEXT,
  "ibm-openapi-validator/resource-response-consistency/Spectral rule: ibm-resource-response-consistency \u203a Should yield errors \u203a PUT request on generic, non-collection path does not return canonical schema":
    CONTEXT,
  "ibm-openapi-validator/resource-response-consistency/Spectral rule: ibm-resource-response-consistency \u203a Should yield errors \u203a PUT request on collection path does not return collection schema":
    CONTEXT,
  "ibm-openapi-validator/schema-naming-convention/Spectral rule: ibm-schema-naming-convention \u203a Should not yield errors \u203a Clean spec":
    CONTEXT,
  "ibm-openapi-validator/schema-naming-convention/Spectral rule: ibm-schema-naming-convention \u203a Should not yield errors \u203a Collection schema and list property items schema are correctly named":
    CONTEXT,
  "ibm-openapi-validator/schema-naming-convention/Spectral rule: ibm-schema-naming-convention \u203a Should not yield errors \u203a Collection schema is correctly named and resource list prop items use summary schema":
    CONTEXT,
  "ibm-openapi-validator/schema-naming-convention/Spectral rule: ibm-schema-naming-convention \u203a Should not yield errors \u203a Unidentifiable resource list property items schema is incorrectly named":
    CONTEXT,
  "ibm-openapi-validator/schema-naming-convention/Spectral rule: ibm-schema-naming-convention \u203a Should not yield errors \u203a Collection schema would be incorrectly named but there is no canonical schema for reference":
    CONTEXT,
  "ibm-openapi-validator/schema-naming-convention/Spectral rule: ibm-schema-naming-convention \u203a Should not yield errors \u203a Prototype schema in POST request body is correctly named":
    CONTEXT,
  "ibm-openapi-validator/schema-naming-convention/Spectral rule: ibm-schema-naming-convention \u203a Should not yield errors \u203a Prototype schema in POST request body uses canonical schema":
    CONTEXT,
  "ibm-openapi-validator/schema-naming-convention/Spectral rule: ibm-schema-naming-convention \u203a Should not yield errors \u203a Prototype schema in PUT request body is correctly named":
    CONTEXT,
  "ibm-openapi-validator/schema-naming-convention/Spectral rule: ibm-schema-naming-convention \u203a Should not yield errors \u203a Prototype schema in PUT request body uses canonical schema":
    CONTEXT,
  "ibm-openapi-validator/schema-naming-convention/Spectral rule: ibm-schema-naming-convention \u203a Should not yield errors \u203a Prototype schema in PUT request body is incorrectly named but the path is not resource-oriented":
    CONTEXT,
  "ibm-openapi-validator/schema-naming-convention/Spectral rule: ibm-schema-naming-convention \u203a Should not yield errors \u203a Patch schema is correctly named":
    CONTEXT,
  "ibm-openapi-validator/schema-naming-convention/Spectral rule: ibm-schema-naming-convention \u203a Should yield errors \u203a Collection schema is incorrectly named":
    CONTEXT,
  "ibm-openapi-validator/schema-naming-convention/Spectral rule: ibm-schema-naming-convention \u203a Should yield errors \u203a Collection resource list property items schema is incorrectly named":
    CONTEXT,
  "ibm-openapi-validator/schema-naming-convention/Spectral rule: ibm-schema-naming-convention \u203a Should yield errors \u203a Collection resource list property items schema (referenced) is incorrectly named":
    CONTEXT,
  "ibm-openapi-validator/schema-naming-convention/Spectral rule: ibm-schema-naming-convention \u203a Should yield errors \u203a Collection resource list property items schema (in composed model) is incorrectly named":
    CONTEXT,
  "ibm-openapi-validator/schema-naming-convention/Spectral rule: ibm-schema-naming-convention \u203a Should yield errors \u203a Prototype schema in POST request body is incorrectly named":
    CONTEXT,
  "ibm-openapi-validator/schema-naming-convention/Spectral rule: ibm-schema-naming-convention \u203a Should yield errors \u203a Prototype schema in referenced POST request body is incorrectly named":
    CONTEXT,
  "ibm-openapi-validator/schema-naming-convention/Spectral rule: ibm-schema-naming-convention \u203a Should yield errors \u203a Prototype schema in PUT request body is incorrectly named":
    CONTEXT,
  "ibm-openapi-validator/schema-naming-convention/Spectral rule: ibm-schema-naming-convention \u203a Should yield errors \u203a Patch schema (merge patch) is incorrectly named":
    CONTEXT,
  "ibm-openapi-validator/schema-naming-convention/Spectral rule: ibm-schema-naming-convention \u203a Should yield errors \u203a Patch schema (json patch) is incorrectly named":
    CONTEXT,
  "ibm-openapi-validator/securityscheme-attributes/Spectral rule: ibm-security-scheme-attributes \u203a Should not yield errors \u203a Clean spec":
    CONTEXT,
  "ibm-openapi-validator/securityscheme-attributes/Spectral rule: ibm-security-scheme-attributes \u203a Should not yield errors \u203a Relative URLs within security schemes":
    CONTEXT,
  "ibm-openapi-validator/securityscheme-attributes/Spectral rule: ibm-security-scheme-attributes \u203a Should not yield errors \u203a Relative URLs with base url that ends in backslash":
    CONTEXT,
  "ibm-openapi-validator/securityscheme-attributes/Spectral rule: ibm-security-scheme-attributes \u203a Should yield errors \u203a Miscellaneous errors \u203a Missing type property":
    CONTEXT,
  "ibm-openapi-validator/securityscheme-attributes/Spectral rule: ibm-security-scheme-attributes \u203a Should yield errors \u203a Miscellaneous errors \u203a Invalid type property":
    CONTEXT,
  "ibm-openapi-validator/securityscheme-attributes/Spectral rule: ibm-security-scheme-attributes \u203a Should yield errors \u203a http errors \u203a Missing scheme property":
    CONTEXT,
  "ibm-openapi-validator/securityscheme-attributes/Spectral rule: ibm-security-scheme-attributes \u203a Should yield errors \u203a apiKey errors \u203a Missing in property":
    CONTEXT,
  "ibm-openapi-validator/securityscheme-attributes/Spectral rule: ibm-security-scheme-attributes \u203a Should yield errors \u203a apiKey errors \u203a Invalid in property":
    CONTEXT,
  "ibm-openapi-validator/securityscheme-attributes/Spectral rule: ibm-security-scheme-attributes \u203a Should yield errors \u203a apiKey errors \u203a Missing name property":
    CONTEXT,
  "ibm-openapi-validator/securityscheme-attributes/Spectral rule: ibm-security-scheme-attributes \u203a Should yield errors \u203a openIdConnect errors \u203a Missing openIdConnectUrl property":
    CONTEXT,
  "ibm-openapi-validator/securityscheme-attributes/Spectral rule: ibm-security-scheme-attributes \u203a Should yield errors \u203a openIdConnect errors \u203a Invalid openIdConnectUrl property":
    CONTEXT,
  "ibm-openapi-validator/securityscheme-attributes/Spectral rule: ibm-security-scheme-attributes \u203a Should yield errors \u203a oauth2 errors \u203a Missing flows property":
    CONTEXT,
  "ibm-openapi-validator/securityscheme-attributes/Spectral rule: ibm-security-scheme-attributes \u203a Should yield errors \u203a oauth2 errors \u203a Empty flows property":
    CONTEXT,
  "ibm-openapi-validator/securityscheme-attributes/Spectral rule: ibm-security-scheme-attributes \u203a Should yield errors \u203a oauth2 errors \u203a oauth2 implicit errors \u203a Empty implicit flow":
    CONTEXT,
  "ibm-openapi-validator/securityscheme-attributes/Spectral rule: ibm-security-scheme-attributes \u203a Should yield errors \u203a oauth2 errors \u203a oauth2 implicit errors \u203a Invalid implicit flow":
    CONTEXT,
  "ibm-openapi-validator/securityscheme-attributes/Spectral rule: ibm-security-scheme-attributes \u203a Should yield errors \u203a oauth2 errors \u203a oauth2 authorizationCode errors \u203a Empty authorizationCode flow":
    CONTEXT,
  "ibm-openapi-validator/securityscheme-attributes/Spectral rule: ibm-security-scheme-attributes \u203a Should yield errors \u203a oauth2 errors \u203a oauth2 authorizationCode errors \u203a Invalid authorizationCode flow":
    CONTEXT,
  "ibm-openapi-validator/securityscheme-attributes/Spectral rule: ibm-security-scheme-attributes \u203a Should yield errors \u203a oauth2 errors \u203a oauth2 clientCredentials errors \u203a Empty clientCredentials flow":
    CONTEXT,
  "ibm-openapi-validator/securityscheme-attributes/Spectral rule: ibm-security-scheme-attributes \u203a Should yield errors \u203a oauth2 errors \u203a oauth2 clientCredentials errors \u203a Invalid clientCredentials flow":
    CONTEXT,
  "ibm-openapi-validator/securityscheme-attributes/Spectral rule: ibm-security-scheme-attributes \u203a Should yield errors \u203a oauth2 errors \u203a oauth2 password errors \u203a Empty password flow":
    CONTEXT,
  "ibm-openapi-validator/securityscheme-attributes/Spectral rule: ibm-security-scheme-attributes \u203a Should yield errors \u203a oauth2 errors \u203a oauth2 password errors \u203a Invalid password flow":
    CONTEXT,
  "azure-openapi-validator/avoid-msdn-references/AvoidMsdnReferences should find errors": QUERY,
  "azure-openapi-validator/avoid-msdn-references/AvoidMsdnReferences should find no errors": QUERY,
  "azure-openapi-validator/camel-case/DefinitionsPropertiesNamesCamelCase should find errors": QUERY,
  "azure-openapi-validator/camel-case/DefinitionsPropertiesNamesCamelCase should find no errors": QUERY,
  "azure-openapi-validator/header-disallowed/HeaderDisallowed should find errors": ORDER,
  "azure-openapi-validator/latest-version-of-common-types-must-be-used/LatestVersionOfCommonTypesMustBeUsed should find errors for obsolete version":
    REFS,
  "azure-openapi-validator/latest-version-of-common-types-must-be-used/LatestVersionOfCommonTypesMustBeUsed should find no errors":
    REFS,
  "azure-openapi-validator/lro-error-response/LroErrorContent should find errors for ErrorResponse in same file": QUERY,
  "azure-openapi-validator/lro-error-response/LroErrorContent should not find errors": QUERY,
  "azure-openapi-validator/lro-error-response/LroErrorContent should find errors for outdated common types.json": QUERY,
  "azure-openapi-validator/lro-error-response/LroErrorContent should not find errors for future common types.json":
    QUERY,
  "azure-openapi-validator/lro-patch-provisioning-state-specified/ProvisioningStateSpecifiedForLROPatch referencing definitions from same swagger without properties should find errors":
    QUERY,
  "azure-openapi-validator/lro-patch-provisioning-state-specified/ProvisioningStateSpecifiedForLROPatch with a properties property but no provisioningState property inside properties should find errors":
    QUERY,
  "azure-openapi-validator/lro-patch-provisioning-state-specified/ProvisioningStateSpecifiedForLROPatch referencing definitions from different swagger should find errors":
    QUERY,
  "azure-openapi-validator/lro-patch-provisioning-state-specified/ProvisioningStateSpecifiedForLROPatch referencing definitions from different swagger should find no errors":
    QUERY,
  "azure-openapi-validator/lro-patch-provisioning-state-specified/ProvisioningStateSpecifiedForLROPatch should find no errors":
    QUERY,
  "azure-openapi-validator/lro-patch-provisioning-state-specified/ProvisioningStateSpecifiedForSyncPatch- without provisioning state should find no errors":
    QUERY,
  "azure-openapi-validator/lro-patch-provisioning-state-specified/ProvisioningStateSpecifiedForSyncPatch- with provisioning state should find no errors":
    QUERY,
  "azure-openapi-validator/no-duplicate-paths-for-scope-parameter/NoDuplicatePathsForScopeParameter should find errors":
    QUERY,
  "azure-openapi-validator/no-duplicate-paths-for-scope-parameter/NoDuplicatePathsForScopeParameter should find no errors with scope parameter":
    QUERY,
  "azure-openapi-validator/no-duplicate-paths-for-scope-parameter/NoDuplicatePathsForScopeParameter should find no errors with explicitly defined scopes":
    QUERY,
  "azure-openapi-validator/no-duplicate-paths-for-scope-parameter/NoDuplicatePathsForScopeParameter should find errors for billing scope":
    QUERY,
  "azure-openapi-validator/no-duplicate-paths-for-scope-parameter/NoDuplicatePathsForScopeParameter should not find errors for billing scope":
    QUERY,
  "azure-openapi-validator/no-duplicate-paths-for-scope-parameter/NoDuplicatePathsForScopeParameter should find errors for other scopes":
    QUERY,
  "azure-openapi-validator/no-duplicate-paths-for-scope-parameter/NoDuplicatePathsForScopeParameter should not find errors for list and point get paths":
    QUERY,
  "azure-openapi-validator/non-empty-client-name/NonEmptyClientName should find errors": QUERY,
  "azure-openapi-validator/non-empty-client-name/NonEmptyClientName should find no errors": QUERY,
  "azure-openapi-validator/operations-api-uses-common-types/OperationsApiSchemaUsesCommonTypes should find errors when using redefined common type in another file":
    REFS,
  "azure-openapi-validator/operations-api-uses-common-types/OperationsApiSchemaUsesCommonTypes should find no errors":
    REFS,
  "azure-openapi-validator/parameter-names-convention/ParameterNamesConvention should find errors": ORDER,
  "azure-openapi-validator/parameter-names-unique/ParameterNamesUnique should find errors": ORDER,
  "azure-openapi-validator/parameter-not-using-common-types/ParameterNotUsingCommonTypes should find no errors": REFS,
  "azure-openapi-validator/parameters-in-point-get/ParametersInPointGet should find errors for nested path": NESTED,
  "azure-openapi-validator/parameters-in-point-get/ParametersInPointGet should find errors for top level path": NESTED,
  "azure-openapi-validator/parameters-in-point-get/ParametersInPointGet should find errors for more than one query param":
    NESTED,
  "azure-openapi-validator/parameters-in-point-get/ParametersInPointGet should flag error for other query params but should not flag error for api-version param":
    NESTED,
  "azure-openapi-validator/parameters-in-point-get/ParametersInPointGet should find errors for x-ms-paths": NESTED,
  "azure-openapi-validator/path-param-schema/PathParameterSchema should find oas3 errors": ORDER,
  "azure-openapi-validator/query-parameters-in-collection-get/QueryParametersInCollectionGet should find errors for top level path":
    NESTED,
  "azure-openapi-validator/query-parameters-in-collection-get/QueryParametersInCollectionGet should find errors for nested path":
    NESTED,
  "azure-openapi-validator/query-parameters-in-collection-get/QueryParametersInCollectionGet should find errors for more than one query param":
    NESTED,
  "azure-openapi-validator/query-parameters-in-collection-get/QueryParametersInCollectionGet should flag error for other query params but should not flag error for api-version param":
    NESTED,
  "azure-openapi-validator/query-parameters-in-collection-get/QueryParametersInCollectionGet should find errors for x-ms-paths":
    NESTED,
  "azure-openapi-validator/resource-names-restriction/ResourceNameRestriction should find errors on path level": QUERY,
  "azure-openapi-validator/resource-names-restriction/ResourceNameRestriction should find errors on operation level":
    QUERY,
  "azure-openapi-validator/resource-names-restriction/ResourceNameRestriction should find no errors": QUERY,
  "azure-openapi-validator/resource-names-restriction/ResourceNameRestriction should find no errors for system-defined variables":
    QUERY,
  "azure-openapi-validator/resource-names-restriction/ResourceNameRestriction should find no errors for type enums":
    QUERY,
  "azure-openapi-validator/schema-type-and-format/az-schema-type-and-format should find errors": ORDER,
  "azure-openapi-validator/system-data-definitions-common-types/SystemDataDefinitionsCommonTypes should find errors":
    REFS,
  "azure-openapi-validator/system-data-definitions-common-types/SystemDataDefinitionsCommonTypes should find no errors":
    REFS,
  "azure-openapi-validator/valid-query-parameters-for-point-operations/ValidQueryParametersForPointOperations should find errors for top level path":
    NESTED,
  "azure-openapi-validator/valid-query-parameters-for-point-operations/ValidQueryParametersForPointOperations should find errors for nested path":
    NESTED,
  "azure-openapi-validator/valid-query-parameters-for-point-operations/ValidQueryParametersForPointOperations should find errors for more than one query param":
    NESTED,
  "azure-openapi-validator/valid-query-parameters-for-point-operations/ValidQueryParametersForPointOperations should flag error for other query params but should not flag error for api-version param":
    NESTED,
  "azure-openapi-validator/valid-query-parameters-for-point-operations/ValidQueryParametersForPointOperations should find errors for x-ms-paths":
    NESTED,
  "azure-openapi-validator/validate-original-uri/LroWithOriginalUriAsFinalState should find errors for final-stat-via:original-uri":
    CONTEXT,
  "azure-openapi-validator/validate-original-uri/LroWithOriginalUriAsFinalState should find no errors": CONTEXT,
  "azure-openapi-validator/xms-client-name/XmsClientName: invalid combinations (x-ms-client-name matches name)": ORDER,
}
