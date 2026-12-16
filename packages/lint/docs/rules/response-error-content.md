# response-error-content

Error responses describe their body.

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
paths:
  /pets:
    get:
      responses: { '200': { description: ok }, '404': { description: not found } }
```

Messages:

- Error response "404" of operation "GET /pets" has no "content"

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths:
  /pets:
    get:
      responses:
        '200': { description: ok }
        '404':
          description: not found
          content: { application/problem+json: { schema: { type: object } } }
```

