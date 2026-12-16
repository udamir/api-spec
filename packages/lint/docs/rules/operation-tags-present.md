# operation-tags-present

Every operation has at least one tag.

| | |
| --- | --- |
| Category | docs |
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
  /pets:
    get: { tags: [], responses: {} }
```

Messages:

- Operation "GET /pets" has no "tags"

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info: { title: t, version: '1' }
paths:
  /pets:
    get: { tags: [pets], responses: {} }
```

