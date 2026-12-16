# response-code-valid

Every key of a Responses object is a response code, a range or default.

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
  /pets:
    get:
      responses: { '20': { description: ok } }
```

Messages:

- Response code "20" is not valid

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths:
  /pets:
    get:
      responses: { '2XX': { description: ok } }
```

