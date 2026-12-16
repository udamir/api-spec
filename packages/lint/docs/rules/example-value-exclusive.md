# example-value-exclusive

An Example object gives its value one way.

| | |
| --- | --- |
| Category | spec |
| API types | OpenAPI |
| Versions | `oas3_0`, `oas3_1`, `oas3_2` |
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
  examples:
    Cat: { value: cat, externalValue: 'https://petstore.io/cat.json' }
```

Messages:

- Example has both "value" and "externalValue"

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths: {}
components:
  examples:
    Cat: { value: cat }
```

