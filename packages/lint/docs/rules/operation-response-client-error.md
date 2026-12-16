# operation-response-client-error

Every operation defines a 4xx response.

| | |
| --- | --- |
| Category | design |
| API types | OpenAPI |
| Versions | `oas2`, `oas3_0`, `oas3_1`, `oas3_2` |
| Presets | `aspec:all` |
| Default severity | warn |

## Options

None.

## Examples

### Reported (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths:
  /pets:
    get: { responses: { '200': { description: ok } } }
```

Messages:

- Operation "GET /pets" defines no 4xx response

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths:
  /pets:
    get: { responses: { '200': { description: ok }, '400': { description: bad } } }
```

