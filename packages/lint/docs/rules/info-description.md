# info-description

The Info object describes the API.

| | |
| --- | --- |
| Category | docs |
| API types | OpenAPI, AsyncAPI, Arazzo |
| Versions | `arazzo1`, `oas2`, `oas3_0`, `oas3_1`, `oas3_2`, `async2`, `async3` |
| Presets | `aspec:recommended`, `aspec:all` |
| Default severity | warn |

## Options

None.

## Examples

### Reported (Arazzo)

```yaml
arazzo: 1.0.1
info: { title: Pets, version: '1' }
sourceDescriptions: [{ name: api, url: api.yaml }]
workflows: [{ workflowId: buy, steps: [{ stepId: a, operationId: x }] }]
```

Messages:

- Info has no "description"

### Passes (Arazzo)

```yaml
arazzo: 1.0.1
info: { title: Pets, version: '1', description: Buying a pet }
sourceDescriptions: [{ name: api, url: api.yaml }]
workflows: [{ workflowId: buy, steps: [{ stepId: a, operationId: x }] }]
```

### Reported (OpenAPI)

```yaml
openapi: 3.1.0
info:
  title: Pets
  version: '1'
  contact: { name: n }
paths: {}
```

Messages:

- Info has no "description"

### Reported (OpenAPI)

```yaml
openapi: 3.1.0
info:
  title: Pets
  version: '1'
  description: ' '
paths: {}
```

Messages:

- Info has an empty "description"

### Passes (OpenAPI)

```yaml
openapi: 3.1.0
info:
  title: Pets
  version: '1'
  description: Pet store
paths: {}
```

