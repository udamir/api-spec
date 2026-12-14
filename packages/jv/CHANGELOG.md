# Changelog

## 0.1.0 (2026-12-12)

- **Ajv's results without Ajv:** JSON Schema draft 4 to 2020-12 with Ajv 8.20.0's verdicts and error objects.
- **Spectral's messages:** `SchemaValidator` and `DocumentValidator` report what Spectral 6.17.1's schema rules report.
- **Example validation:** `@api-spec/jv/examples` checks OpenAPI, AsyncAPI, Arazzo and GraphQL examples and defaults.
- **Three semantics:** `spectral`, `redocly` or `native` results, one validator per document, or a plain Ajv's.
- **Small footprint:** one dependency (json-crawl), no Node built-ins, runs in browsers and workers; Node.js 22.18 or newer.
- **Internal entry:** `@api-spec/jv/internal` serves `@api-spec/lint` and has no compatibility guarantee.
