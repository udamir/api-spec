# Divergences between parser-js and Spectral 6.17.1

217 cases: 168 with a `spectral:asyncapi` equivalent, 49 for parser-js-only rules. 44 mapped cases differ: parser-js's expectation (its rule's results, each containing the expected fields, same count and order) does not match Spectral's results of the mapped rules. The fixture records both; `expect` is Spectral's result.

| Case | Name | Divergence |
|---|---|---|
| parser-js/asyncapi-document-unresolved#1 | invalid case for 2.X.X (reference for operation object is not allowed) | upstream 1 result(s), Spectral 0 |
| parser-js/asyncapi-document-unresolved#3 | valid case for 3.X.X with square brackets in channel key and $ref path | upstream 0 result(s), Spectral 1 |
| parser-js/asyncapi-info-contact-properties#1 | contact properties are missing | #0 message: upstream "Contact object should have \"name\", \"url\" and \"email\" fields." / Spectral "Contact object must have \"name\", \"url\" and \"email\"." |
| parser-js/asyncapi-info-contact#1 | contact property is missing | #0 message: upstream "Info object should have \"contact\" object." / Spectral "Info object must have \"contact\" object." |
| parser-js/asyncapi-info-description#1 | description property is missing | #0 message: upstream "Info \"description\" should be present and non-empty string." / Spectral "Info \"description\" must be present and non-empty string." |
| parser-js/asyncapi-info-license-url#1 | license's url property is missing | #0 message: upstream "License object should have \"url\" field." / Spectral "License object must include \"url\"." |
| parser-js/asyncapi-info-license#1 | license property is missing | #0 message: upstream "Info object should have \"license\" object." / Spectral "Info object must have \"license\" object." |
| parser-js/asyncapi-latest-version#1 | invalid case | #0 message: upstream "The latest version of AsyncAPi is not used. It is recommended update to the \"3.1.0\" version." / Spectral "The latest version is not used. You should update to the \"3.1.0\" version." |
| parser-js/asyncapi-servers#1 | servers property is missing | #0 message: upstream "AsyncAPI document should have non-empty \"servers\" object." / Spectral "AsyncAPI object must have non-empty \"servers\" object." |
| parser-js/asyncapi-servers#2 | servers property is empty | #0 message: upstream "AsyncAPI document should have non-empty \"servers\" object." / Spectral "AsyncAPI object must have non-empty \"servers\" object." |
| parser-js/asyncapi-unused-component#1 | possible component is unused (core component) | upstream 1 result(s), Spectral 0 |
| parser-js/asyncapi-unused-component#2 | possible component is unused (core component) - mixed use case | upstream 1 result(s), Spectral 0 |
| parser-js/asyncapi-unused-component#3 | possible component is unused (extension component) | upstream 1 result(s), Spectral 0 |
| parser-js/asyncapi-unused-component#4 | possible component is unused (extension component) - mixed use case | upstream 1 result(s), Spectral 0 |
| parser-js/asyncapi-unused-component#5 | possible component is unused - different kind of components | upstream 2 result(s), Spectral 1; #0 message: upstream "Potentially unused component has been detected in AsyncAPI document." / Spectral "Potentially unused components schema has been detected."; path: upstream components.messages.unusedMessage / Spectral components.schemas.unusedSchema; severity: upstream 2 / Spectral 1 |
| parser-js/asyncapi2-channel-no-empty-parameter#1 | channels.{channel} contains empty parameter substitution pattern | #0 message: upstream "Channel address should not have empty parameter substitution pattern." / Spectral "Channel path must not have empty parameter substitution pattern." |
| parser-js/asyncapi2-channel-no-query-nor-fragment#1 | channels.{channel} contains a query delimiter | #0 message: upstream "Channel address should not include query (\"?\") or fragment (\"#\") delimiter." / Spectral "Channel path must not include query (\"?\") or fragment (\"#\") delimiter."; severity: upstream 0 / Spectral 1 |
| parser-js/asyncapi2-channel-no-query-nor-fragment#2 | channels.{channel} contains a fragment delimiter | #0 message: upstream "Channel address should not include query (\"?\") or fragment (\"#\") delimiter." / Spectral "Channel path must not include query (\"?\") or fragment (\"#\") delimiter."; severity: upstream 0 / Spectral 1 |
| parser-js/asyncapi2-channel-no-trailing-slash#1 | channels.{channel} ends with a trailing slash | #0 message: upstream "Channel address should not end with slash." / Spectral "Channel path must not end with slash." |
| parser-js/asyncapi2-message-examples#7 | case with falsy payload (invalid case) | Spectral throws: Error running Nimma: $.components.messages.* threw: ErrorWithCause("Function \"asyncApi2MessageExamplesValidation\" threw an exception: ") |
| parser-js/asyncapi2-message-examples#10 | case with falsy headers (invalid case) | Spectral throws: Error running Nimma: $.components.messages.* threw: ErrorWithCause("Function \"asyncApi2MessageExamplesValidation\" threw an exception: ") |
| parser-js/asyncapi2-message-examples#11 | valid avro spec case | upstream 0 result(s), Spectral 1 |
| parser-js/asyncapi2-message-examples#12 | invalid example from avro spec case | upstream 0 result(s), Spectral 1 |
| parser-js/asyncapi2-message-examples#13 | avro can contain null values | upstream 0 result(s), Spectral 1 |
| parser-js/asyncapi2-message-examples#14 | handles oneOf processing | upstream 1 result(s), Spectral 2; #0 message: upstream "\"payload\" property type must be string" / Spectral "schema is invalid: data/type must be equal to one of the allowed values, data/type must be array, data/type must match a schema in anyOf"; path: upstream channels.someChannel.publish.message.oneOf.1.examples.0.payload / Spectral channels.someChannel.publish.message.oneOf.0.examples.0.payload |
| parser-js/asyncapi2-operation-operationId#1 | valid case (with traits) | upstream 0 result(s), Spectral 1 |
| parser-js/asyncapi2-operation-operationId#2 | invalid case | #0 message: upstream "Operation should have an \"operationId\" field defined." / Spectral "Operation must have \"operationId\"."; severity: upstream 1 / Spectral 0 |
| parser-js/asyncapi2-operation-operationId#3 | invalid case (with traits) | #0 message: upstream "Operation should have an \"operationId\" field defined." / Spectral "Operation must have \"operationId\"."; severity: upstream 1 / Spectral 0 |
| parser-js/asyncapi2-schemas#1 | invalid schema | #0 message: upstream "must be array" / Spectral "\"oneOf\" property type must be array" |
| parser-js/asyncapi2-schemas#2 | invalid schema (components.messages case) | #0 message: upstream "must be array" / Spectral "\"oneOf\" property type must be array" |
| parser-js/asyncapi2-schemas#3 | invalid schema (components.channels case) | upstream 2 result(s), Spectral 0 |
| parser-js/asyncapi2-schemas#4 | invalid schema (oneOf case) | upstream 3 result(s), Spectral 0 |
| parser-js/asyncapi2-schemas#5 | valid case with supported schema format | upstream 0 result(s), Spectral 1 |
| parser-js/asyncapi2-schemas#6 | valid case with non supported schema format | #0 message: upstream "No schema parser registered for \"not existing\"" / Spectral "Message schema validation is only supported with default unspecified \"schemaFormat\"."; severity: upstream 1 / Spectral 2 |
| parser-js/asyncapi2-server-no-empty-variable#1 | {server}.url property contains empty variable substitution pattern | #0 message: upstream "Server URL should not have empty variable substitution pattern." / Spectral "Server URL must not have empty variable substitution pattern." |
| parser-js/asyncapi2-server-no-trailing-slash#1 | {server}.url property ends with a trailing slash | #0 message: upstream "Server URL should not end with slash." / Spectral "Server URL must not end with slash." |
| parser-js/asyncapi2-server-variables#4 | server has redundant url variables | #0 message: upstream "Server's \"variables\" object has redundant defined \"anotherParam1\" url variable." / Spectral "Server's \"variables\" object has unused defined \"anotherParam1\" url variable." |
| parser-js/asyncapi2-server-variables#5 | server has redundant url variables (in the components.servers) | #0 message: upstream "Server's \"variables\" object has redundant defined \"anotherParam1\" url variable." / Spectral "Server's \"variables\" object has unused defined \"anotherParam1\" url variable." |
| parser-js/asyncapi2-tags#1 | tags property is missing | #0 message: upstream "AsyncAPI object should have non-empty \"tags\" array." / Spectral "AsyncAPI object must have non-empty \"tags\" array." |
| parser-js/asyncapi3-channel-no-query-nor-fragment#1 | channels.{channel} contains a query delimiter | upstream 1 result(s), Spectral 0 |
| parser-js/asyncapi3-channel-no-query-nor-fragment#2 | channels.{channel} contains a fragment delimiter | upstream 1 result(s), Spectral 0 |
| parser-js/asyncapi3-channel-servers#5 | invalid case | upstream 1 result(s), Spectral 0 |
| parser-js/asyncapi3-channel-servers#6 | invalid case - one server is defined, another one not | upstream 1 result(s), Spectral 0 |
| parser-js/asyncapi3-channel-servers#7 | invalid case - without defined servers | upstream 1 result(s), Spectral 0 |

## parser-js-only rules

The 49 cases of rules `spectral:asyncapi` has no equivalent for enable their rule by its parser-js id, an alias of a catalog rule (no `parser-js` ruleset; the `ruleset` of these fixtures only names the rule), compile it through the catalog with the parser-js and Spectral implementations and compare with parser-js's own expectation. 7 differ:

| Case | Name | Divergence |
|---|---|---|
| parser-js/asyncapi-is-asyncapi#1 | invalid case | not a catalog rule (format detection): fast-lint reports `unrecognized-format` (a warning) for a document no ruleset format matches |
| parser-js/asyncapi-is-asyncapi#2 | unsupported case | not a catalog rule (format detection): fast-lint detects "2.1.37" as AsyncAPI 2.1 (Spectral's `aas2_1`); parser-js accepts only the versions @asyncapi/specs publishes |
| parser-js/asyncapi2-message-examples-custom-format#4 | handles oneOf processing | #2 message: fast-lint, as @stoplight/spectral-functions 1.11.1 (Spectral 6.17.1), adds ". None of the schemas matched, see the other errors reported for this value" to an unmatched `oneOf`; parser-js's expectation comes from an earlier spectral-functions |
| parser-js/asyncapi3-channel-parameters#3 | invalid case - parameters defined but address has no placeholders | `asyncapi3-channel-parameters` is an alias of `channel-parameters`, implemented (as every parser-js id with a `spectral:asyncapi` equivalent) by Spectral's `asyncapi-channel-parameters`, which reports nothing for an address without parameters (an absent or null address is the channel key); parser-js's 3.x function reports every defined parameter as redundant |
| parser-js/asyncapi3-channel-parameters#4 | invalid case - parameters defined but address is null | `asyncapi3-channel-parameters` is an alias of `channel-parameters`, implemented (as every parser-js id with a `spectral:asyncapi` equivalent) by Spectral's `asyncapi-channel-parameters`, which reports nothing for an address without parameters (an absent or null address is the channel key); parser-js's 3.x function reports every defined parameter as redundant |
| parser-js/asyncapi3-channel-parameters#5 | invalid case - parameters defined but address is absent | `asyncapi3-channel-parameters` is an alias of `channel-parameters`, implemented (as every parser-js id with a `spectral:asyncapi` equivalent) by Spectral's `asyncapi-channel-parameters`, which reports nothing for an address without parameters (an absent or null address is the channel key); parser-js's 3.x function reports every defined parameter as redundant |
| parser-js/asyncapi3-channel-parameters#9 | invalid case - parameters in components.channels | `asyncapi3-channel-parameters` is an alias of `channel-parameters`, implemented (as every parser-js id with a `spectral:asyncapi` equivalent) by Spectral's `asyncapi-channel-parameters`, which reports nothing for an address without parameters (an absent or null address is the channel key); parser-js's 3.x function reports every defined parameter as redundant |
