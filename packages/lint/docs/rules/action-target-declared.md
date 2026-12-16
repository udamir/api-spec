# action-target-declared

Success and failure actions go to declared steps and workflows.

| | |
| --- | --- |
| Category | refs |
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
    steps: [{ stepId: find, operationId: x, onSuccess: [{ name: next, type: goto, stepId: pay }] }]
```

Messages:

- Action "next" goes to step "pay", which workflow "buy" does not have

### Passes (Arazzo)

```yaml
arazzo: 1.0.1
info: { title: Pets, version: '1' }
sourceDescriptions: [{ name: api, url: api.yaml }]
workflows:
  - workflowId: buy
    steps:
      - { stepId: find, operationId: x, onSuccess: [{ name: next, type: goto, stepId: pay }] }
      - { stepId: pay, operationId: y, onFailure: [{ name: again, type: goto, workflowId: buy }] }
```

