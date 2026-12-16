# schema-array-limited

Arrays the API accepts have a maximum number of items.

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
    post:
      requestBody: { content: { application/json: { schema: { type: array, items: { type: integer } } } } }
      responses: { '200': { description: ok } }
```

Messages:

- Array schema has no "maxItems"

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths:
  /pets:
    post:
      requestBody: { content: { application/json: { schema: { type: array, maxItems: 50, items: { type: integer } } } } }
      responses: { '200': { description: ok } }
```

