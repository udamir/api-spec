# parameter-path-declared

Every variable of a path template has a path parameter in each operation of the path.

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
paths:
  /pets/{id}:
    get: { responses: {} }
```

Messages:

- Operation "GET /pets/{id}" has no path parameter "id"

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths:
  /pets/{id}:
    parameters: [{ name: id, in: path, required: true }]
    get: { responses: {} }
```

