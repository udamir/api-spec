# security-requirement-not-anonymous

No security requirement is empty, which would allow anonymous access.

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
security: [{ key: [] }, {}]
paths: {}
components:
  securitySchemes:
    key: { type: apiKey, name: X-Key, in: header }
```

Messages:

- Security requirement is empty, which allows anonymous access

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
security: [{ key: [] }]
paths: {}
components:
  securitySchemes:
    key: { type: apiKey, name: X-Key, in: header }
```

