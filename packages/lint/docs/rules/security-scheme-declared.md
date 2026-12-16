# security-scheme-declared

Every name of a security requirement is a declared security scheme.

| | |
| --- | --- |
| Category | spec |
| API types | OpenAPI, AsyncAPI |
| Versions | `oas2`, `oas3_0`, `oas3_1`, `oas3_2`, `async2` |
| Presets | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| Default severity | error |

## Options

None.

## Examples

### Reported (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths: {}
components:
  securitySchemes:
    api_key: { type: apiKey, name: key, in: header }
security: [{ oauth: [] }]
```

Messages:

- Security scheme "oauth" is not defined

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths: {}
components:
  securitySchemes:
    api_key: { type: apiKey, name: key, in: header }
security: [{ api_key: [] }]
```

