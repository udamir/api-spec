# security-scheme-no-http-basic

No security scheme uses HTTP Basic authentication.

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
    basicAuth: { type: http, scheme: basic }
```

Messages:

- Security scheme "basicAuth" uses HTTP Basic authentication

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths: {}
components:
  securitySchemes:
    bearer: { type: http, scheme: bearer, bearerFormat: JWT }
```

