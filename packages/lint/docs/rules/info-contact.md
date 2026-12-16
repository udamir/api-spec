# info-contact

The Info object names a contact for the API.

| | |
| --- | --- |
| Category | docs |
| API types | OpenAPI, AsyncAPI |
| Versions | `oas2`, `oas3_0`, `oas3_1`, `oas3_2`, `async2`, `async3` |
| Presets | `aspec:all` |
| Default severity | warn |

## Options

None.

## Examples

### Reported (OpenAPI)

```yaml
openapi: 3.1.0
info:
  title: Pets
  version: '1'
  description: d
paths: {}
```

Messages:

- Info has no "contact"

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info:
  title: Pets
  version: '1'
  contact: { name: Pets team }
paths: {}
```

