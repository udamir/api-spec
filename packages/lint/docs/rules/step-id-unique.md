# step-id-unique

Step IDs are unique in their workflow.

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
    steps: [{ stepId: find, operationId: x }, { stepId: find, operationId: y }]
```

Messages:

- Step ID "find" is not unique in workflow "buy"

### Passes (Arazzo)

```yaml
arazzo: 1.0.1
info: { title: Pets, version: '1' }
sourceDescriptions: [{ name: api, url: api.yaml }]
workflows:
  - { workflowId: buy, steps: [{ stepId: find, operationId: x }] }
  - { workflowId: sell, steps: [{ stepId: find, operationId: y }] }
```

