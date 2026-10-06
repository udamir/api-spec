## BENCH-4: Return the schedule name in the symbol list

Migration `BENCH-4-list-schedule-name` on base `000000` (applies as `000001`). 1 changes, 1 endpoints changed, 0 added, 0 removed, 0 breaking, 0 entities changed.

### Endpoints

| Endpoint | Status | Class | Changes | Caused by |
| --- | --- | --- | --- | --- |
| `GET /api/v1/core/symbols` | changed | non-breaking | remove `application~1json/examples` (annotation)<br>add `properties/schedule` (non-breaking) | `c1` |

### Changes

| ID | Operation | Files | Reach |
| --- | --- | --- | --- |
| `c1` | jsonPatch (low-level) | 1 | 1 endpoint(s) |

<details><summary>Low-level changes as before/after</summary>

- `c1` `paths/v1/core/symbols/_schemas/CoreSymbolList.yaml/properties/symbols/items/allOf`: ```null``` → ```[{"$ref":"../../../../../model/CoreSymbol/views/summary.yaml"},{"properties":{"schedule":{"$ref":"../../../../../model/Schedule/views/summary.yaml"}}}]```
- `c1` `paths/v1/core/symbols/_schemas/CoreSymbolList.yaml/properties/symbols/items/$ref`: ```"../../../../../model/CoreSymbol/views/summary.yaml"``` → ```null```

</details>

Derived: 1 revision stamps, 1 endpoints with a changed resolved body.
