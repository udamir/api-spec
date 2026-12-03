// Cases of the third-party suites whose results differ from Spectral 6.17.1's, with the cause. None comes from the
// ruleset load: each is a request for another package, a deviation already decided, or a limit of the fixture.

const STATE =
  "fixture: the upstream test changes the rule or relies on module state in ways the fixture does not record"
const ORDER =
  "engine: the same results in another order, or other match paths, for this source-less document (not from the ruleset load)"
export const CYCLES =
  "resolver: circular references are cut where json-ref-resolver keeps them (D-09), so the rule's `$ref` checks see other nodes"

export const KNOWN: Readonly<Record<string, string>> = {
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
  "azure-openapi-validator/header-disallowed/HeaderDisallowed should find errors": ORDER,
  "azure-openapi-validator/parameter-names-convention/ParameterNamesConvention should find errors": ORDER,
  "azure-openapi-validator/parameter-names-unique/ParameterNamesUnique should find errors": ORDER,
  "azure-openapi-validator/path-param-schema/PathParameterSchema should find oas3 errors": ORDER,
  "azure-openapi-validator/schema-type-and-format/az-schema-type-and-format should find errors": ORDER,
  "azure-openapi-validator/xms-client-name/XmsClientName: invalid combinations (x-ms-client-name matches name)": ORDER,
}
