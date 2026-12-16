# schema-keywords-match-type

A schema with a type has no keyword that only constrains values of other types.

| | |
| --- | --- |
| Category | design |
| API types | OpenAPI, AsyncAPI |
| Versions | `oas2`, `oas3_0`, `oas3_1`, `oas3_2`, `async2`, `async3` |
| Presets | `aspec:recommended`, `aspec:all` |
| Default severity | warn |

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
    Pet: { type: integer, minLength: 1 }
```

Messages:

- "minLength" has no effect on a schema of type "integer"

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths: {}
components:
  schemas:
    Pet: { type: [string, 'null'], minLength: 1 }
```

