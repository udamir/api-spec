# Changelog

## 0.1.0 (2026-12-15)

- **Ajv's results without Ajv:** JSON Schema draft 4 to 2020-12 with Ajv 8.20.0's verdicts, error objects and compile errors, no code generation.
- **Spectral's messages:** `SchemaValidator` and `DocumentValidator` report what Spectral 6.17.1's `schema`, `oasSchema` and `oasExample` report.
- **Ajv's options per document:** `ignoreFormats`, `refSiblings`, `unicodeRegExp`, `ignoreErrorMessage`, and Redocly's `cycles`, `multipleOfPrecision`, `discriminator`.
- **Example validation:** `@api-spec/jv/examples` checks OpenAPI, AsyncAPI, Arazzo and GraphQL examples with `spectral`, `redocly` or `native` semantics.
- **Fast:** 10× faster than Ajv on a first pass over the examples of 60 OpenAPI documents, 18× faster to compile.
- **Small footprint:** one dependency (json-crawl), no Node built-ins, runs in browsers and workers; Node.js 22.18 or newer.
