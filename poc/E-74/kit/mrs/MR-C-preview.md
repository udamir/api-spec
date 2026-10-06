## BENCH-3: Add a description to core symbols, shown on the detail endpoint only

Migration `BENCH-3-symbol-description` on base `000000` (applies as `000001`). 7 changes, 6 endpoints changed, 0 added, 0 removed, 0 breaking, 1 entities changed.

### Endpoints

| Endpoint | Status | Class | Changes | Caused by |
| --- | --- | --- | --- | --- |
| `GET /api/v1/core/symbols` | changed | annotation |  | `c1` `c2` |
| `GET /api/v1/core/symbols/{symbol_id}` | changed | non-breaking | replace `application~1json/examples` (annotation)<br>add `properties/description` (non-breaking) | `c1` `c3` `c4` `c5` |
| `GET /api/v1/lps/{lp_id}/symbols` | changed | annotation |  | `c1` `c2` |
| `POST /api/v1/core/symbols` | changed | non-breaking | replace `application~1json/examples` (annotation)<br>add `properties/description` (non-breaking) | `c1` `c3` |
| `POST /api/v1/lps/{lp_id}/symbols` | changed | annotation |  | `c1` `c2` |
| `PUT /api/v1/core/symbols/{symbol_id}` | changed | non-breaking | replace `application~1json/examples` (annotation)<br>add `properties/description` (non-breaking) | `c1` `c3` |

### Model

#### CoreSymbol (changed)

- field `description` added
- view `CoreSymbol/detail` added; required +[baseAsset, id, name, priceDigits, quoteAsset, symbolGroup, volumeDigits] -[]
- view `CoreSymbol/read` changed; excluded +[description] -[]
- view `CoreSymbol/summary` changed; excluded +[description] -[]
- example `btcusd` changed
- example `eurusd` changed
- reaches 6 endpoint(s); caused by `c1`, `c2`, `c3`, `c4`, `c6`, `c7`

### Changes

| ID | Operation | Files | Reach |
| --- | --- | --- | --- |
| `c1` | addField | 1 | 6 endpoint(s) |
| `c2` | excludeField | 1 | 3 endpoint(s) |
| `c3` | excludeField | 1 | 3 endpoint(s) |
| `c4` | createView | 1 | 1 endpoint(s) |
| `c5` | changeEndpoint | 1 | 1 endpoint(s) |
| `c6` | setExample | 1 | 0 endpoint(s) |
| `c7` | setExample | 1 | 0 endpoint(s) |

<details><summary>ER diagram after</summary>

```mermaid
erDiagram
  CoreSymbol {
    integer id
    string name
    ref symbolGroup
    string baseAsset
    string quoteAsset
    integer volumeDigits
    integer priceDigits
    integer scheduleId FK
    integer updatedAt
    string description
  }
  Lp {
    integer id
    string name
    boolean enabled
  }
  LpSymbol {
    integer id
    integer lpId FK
    integer symbolId FK
    string lpSymbolName
    number markup
  }
  Schedule {
    integer id
    string name
    string timezone
  }
  CoreSymbol }o--|| Schedule : scheduleId
  LpSymbol }o--|| Lp : lpId
  LpSymbol }o--|| CoreSymbol : symbolId
```

</details>

Derived: 7 revision stamps, 6 endpoints with a changed resolved body.
