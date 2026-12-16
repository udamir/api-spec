# step-target-exactly-one

Every step names exactly one operation, channel or workflow.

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
  - { workflowId: buy, steps: [{ stepId: find, operationId: findPet, workflowId: other }] }
  - { workflowId: other, steps: [{ stepId: a, operationId: x }] }
```

Messages:

- Step "find" has more than one of "operationId" and "workflowId"

### Passes (Arazzo)

```yaml
arazzo: 1.0.1
info: { title: Pets, version: '1' }
sourceDescriptions: [{ name: api, url: api.yaml }]
workflows:
  - { workflowId: buy, steps: [{ stepId: find, operationId: findPet }, { stepId: other, workflowId: other }] }
  - { workflowId: other, steps: [{ stepId: a, operationPath: '{$sourceDescriptions.api.url}#/paths/~1pets/get' }] }
```

