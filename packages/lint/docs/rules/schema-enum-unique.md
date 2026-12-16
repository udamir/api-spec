# schema-enum-unique

The values of a schema's enum are distinct.

| | |
| --- | --- |
| Category | spec |
| API types | OpenAPI, AsyncAPI |
| Versions | `oas2`, `oas3_0`, `oas3_1`, `oas3_2`, `async2`, `async3` |
| Presets | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| Default severity | error |

## Options

None.

## Examples

### Reported (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths: {}
components:
  schemas:
    Pet: { type: string, enum: [a, b, a] }
```

Messages:

- Enum value "a" is not unique

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths: {}
components:
  schemas:
    Pet: { type: string, enum: [a, b] }
```

