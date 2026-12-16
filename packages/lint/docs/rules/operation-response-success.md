# operation-response-success

Every operation defines a 2xx or 3xx response.

| | |
| --- | --- |
| Category | design |
| API types | OpenAPI |
| Versions | `oas2`, `oas3_0`, `oas3_1`, `oas3_2` |
| Presets | `aspec:recommended`, `aspec:all` |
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
    get: { responses: { '404': { description: missing } } }
```

Messages:

- Operation "GET /pets" defines no 2xx or 3xx response

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths:
  /pets:
    get: { responses: { 2XX: { description: ok } } }
```

