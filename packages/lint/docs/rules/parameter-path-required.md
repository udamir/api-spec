# parameter-path-required

Every path parameter is required.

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
    get:
      parameters: [{ name: id, in: path }]
      responses: {}
```

Messages:

- Path parameter "id" has no "required: true"

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths:
  /pets/{id}:
    get:
      parameters: [{ name: id, in: path, required: true }]
      responses: {}
```

