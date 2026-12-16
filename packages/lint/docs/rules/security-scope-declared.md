# security-scope-declared

Every scope a security requirement lists is defined by its OAuth2 scheme.

| | |
| --- | --- |
| Category | spec |
| API types | OpenAPI |
| Versions | `oas2`, `oas3_0`, `oas3_1`, `oas3_2` |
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
    auth:
      type: oauth2
      flows: { clientCredentials: { tokenUrl: 'https://auth.petstore.io/token', scopes: { read: Read } } }
security: [{ auth: [write] }]
```

Messages:

- Scope "write" is not defined in security scheme "auth"

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths: {}
components:
  securitySchemes:
    auth:
      type: oauth2
      flows: { clientCredentials: { tokenUrl: 'https://auth.petstore.io/token', scopes: { read: Read } } }
security: [{ auth: [read] }]
```

