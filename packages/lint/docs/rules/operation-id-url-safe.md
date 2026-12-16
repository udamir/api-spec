# operation-id-url-safe

An operationId uses only characters a URL carries without escaping.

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
    get: { operationId: 'list pets', responses: {} }
```

Messages:

- Operation ID "list pets" contains characters that need escaping in a URL

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths:
  /pets:
    get: { operationId: list-pets_v1.2, responses: {} }
```

