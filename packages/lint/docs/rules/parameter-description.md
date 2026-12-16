# parameter-description

Every parameter has a description.

| | |
| --- | --- |
| Category | docs |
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
    get:
      parameters: [{ name: q, in: query }]
      responses: {}
```

Messages:

- Parameter "q" has no "description"

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths:
  /pets:
    get:
      parameters: [{ name: q, in: query, description: Search text }]
      responses: {}
```

