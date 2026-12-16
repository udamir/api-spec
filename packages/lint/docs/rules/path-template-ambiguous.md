# path-template-ambiguous

No request path matches two templates that neither is the more specific of.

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
  /pets/{id}: {}
  /{kind}/mine: {}
```

Messages:

- Path "/{kind}/mine" and "/pets/{id}" can match the same request

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths:
  /pets/{id}: {}
  /pets/mine: {}
```

