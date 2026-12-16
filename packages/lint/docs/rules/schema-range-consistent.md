# schema-range-consistent

A schema's lower bounds are not greater than its upper bounds.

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
    Pet: { type: string, minLength: 5, maxLength: 3 }
```

Messages:

- "minLength" 5 is greater than "maxLength" 3

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths: {}
components:
  schemas:
    Pet: { type: string, minLength: 3, maxLength: 3 }
```

