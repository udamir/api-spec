# security-scheme-urls-https

The authorization, token and discovery URLs of security schemes use https.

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
    oauth:
      type: oauth2
      flows: { clientCredentials: { tokenUrl: 'http://auth.example.com/token', scopes: {} } }
```

Messages:

- URL "http://auth.example.com/token" of security scheme "oauth" does not use https

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths: {}
components:
  securitySchemes:
    oauth:
      type: oauth2
      flows: { clientCredentials: { tokenUrl: 'https://auth.example.com/token', scopes: {} } }
```

