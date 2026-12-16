# schema-object-closed

Objects the API accepts reject undeclared properties.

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
| `direction` | string | `"requests"` | `requests`, `all` | Which schemas are checked: those of requests, or all |

## Examples

### Reported (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths:
  /pets:
    post:
      requestBody: { content: { application/json: { schema: { type: object, properties: { name: { type: string } } } } } }
      responses: { '200': { description: ok } }
```

Messages:

- Object schema accepts undeclared properties

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths:
  /pets:
    post:
      requestBody: { content: { application/json: { schema: { type: object, additionalProperties: false, properties: { name: { type: string } } } } } }
      responses: { '200': { description: ok } }
```

