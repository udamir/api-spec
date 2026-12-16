# security-scheme-no-key-in-query

No API key security scheme sends its key in the query string.

| | |
| --- | --- |
| Category | security |
| Pack | security |
| API types | OpenAPI |
| Versions | `oas2`, `oas3_0`, `oas3_1`, `oas3_2` |
| Presets | `aspec:security` |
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
    key: { type: apiKey, name: api_key, in: query }
```

Messages:

- API key "api_key" of security scheme "key" is sent in the query string

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths: {}
components:
  securitySchemes:
    key: { type: apiKey, name: X-API-Key, in: header }
```

