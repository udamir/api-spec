# response-unauthorized-declared

Secured operations declare a 401 response.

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
security: [{ bearer: [] }]
paths:
  /pets:
    get:
      responses: { '200': { description: ok } }
components:
  securitySchemes:
    bearer: { type: http, scheme: bearer }
```

Messages:

- Secured operation "GET /pets" has no "401" response

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
security: [{ bearer: [] }]
paths:
  /pets:
    get:
      responses: { '200': { description: ok }, '401': { description: no credentials } }
components:
  securitySchemes:
    bearer: { type: http, scheme: bearer }
```

