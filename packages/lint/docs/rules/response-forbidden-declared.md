# response-forbidden-declared

Secured operations declare a 403 response.

| | |
| --- | --- |
| Category | security |
| Pack | security |
| API types | OpenAPI |
| Versions | `oas2`, `oas3_0`, `oas3_1`, `oas3_2` |
| Presets | `aspec:security` |
| Default severity | error |

## Options

| Option | Type | Default | Values | What it changes |
| --- | --- | --- | --- | --- |
| `scopedOnly` | boolean | `false` | any | Only operations whose security requirements list scopes or roles need a 403 response |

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

- Secured operation "GET /pets" has no "403" response

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
security: [{ bearer: [] }]
paths:
  /pets:
    get:
      responses: { '200': { description: ok }, '403': { description: not allowed } }
components:
  securitySchemes:
    bearer: { type: http, scheme: bearer }
```

### Passes (OpenAPI)

With the options `{"scopedOnly":true}`:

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

