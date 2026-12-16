# output-name-valid

Output names have only letters, digits, dots, hyphens and underscores.

| | |
| --- | --- |
| Category | spec |
| API types | Arazzo |
| Versions | `arazzo1` |
| Presets | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| Default severity | error |

## Options

None.

## Examples

### Reported (Arazzo)

```yaml
arazzo: 1.0.1
info: { title: Pets, version: '1' }
sourceDescriptions: [{ name: api, url: api.yaml }]
workflows:
  - workflowId: buy
    steps: [{ stepId: a, operationId: x, outputs: { pet id: $response.body } }]
```

Messages:

- Output name "pet id" does not match "^[a-zA-Z0-9._-]+$"

### Passes (Arazzo)

```yaml
arazzo: 1.0.1
info: { title: Pets, version: '1' }
sourceDescriptions: [{ name: api, url: api.yaml }]
workflows:
  - workflowId: buy
    outputs: { pet.id: $steps.a.outputs.pet_id }
    steps: [{ stepId: a, operationId: x, outputs: { pet_id: $response.body } }]
```

