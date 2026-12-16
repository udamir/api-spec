# path-template-unique

No two paths are the same template with other variable names.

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
  /pets/{id}: {}
  /pets/{name}: {}
```

Messages:

- Path "/pets/{name}" is the same as "/pets/{id}" with other variable names

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths:
  /pets/{id}: {}
  /pets/{id}/toys: {}
```

