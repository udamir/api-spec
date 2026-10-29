## BENCH-6: Remove symbolGroup from the API

Migration `BENCH-6-remove-symbol-group` on base `000000` (applies as `000001`). 4 changes, 6 endpoints changed, 0 added, 0 removed, 3 breaking, 1 entities changed.

### Breaking changes and new versions

- **breaking** `GET /api/v1/core/symbols/{symbol_id}` (changes `c1`, `c4`)
- **breaking** `POST /api/v1/core/symbols` (changes `c1`, `c4`)
- **breaking** `PUT /api/v1/core/symbols/{symbol_id}` (changes `c1`, `c4`)

### Endpoints

| Endpoint | Status | Class | Changes | Caused by |
| --- | --- | --- | --- | --- |
| `GET /api/v1/core/symbols` | changed | annotation |  | `c1` `c4` |
| `GET /api/v1/core/symbols/{symbol_id}` | changed | breaking | replace `application~1json/examples` (annotation)<br>remove `properties/symbolGroup` (breaking)<br>remove `schema/required[v:"symbolGroup"]` (breaking) | `c1` `c4` |
| `GET /api/v1/lps/{lp_id}/symbols` | changed | annotation |  | `c1` `c4` |
| `POST /api/v1/core/symbols` | changed | breaking | replace `application~1json/examples` (annotation)<br>remove `properties/symbolGroup` (non-breaking)<br>replace `application~1json/examples` (annotation)<br>remove `properties/symbolGroup` (breaking)<br>remove `schema/required[v:"symbolGroup"]` (breaking) | `c1` `c4` |
| `POST /api/v1/lps/{lp_id}/symbols` | changed | annotation |  | `c1` `c4` |
| `PUT /api/v1/core/symbols/{symbol_id}` | changed | breaking | replace `application~1json/examples` (annotation)<br>remove `properties/symbolGroup` (non-breaking)<br>replace `application~1json/examples` (annotation)<br>remove `properties/symbolGroup` (breaking)<br>remove `schema/required[v:"symbolGroup"]` (breaking) | `c1` `c4` |

### Model

#### CoreSymbol (changed)

- field `symbolGroup` removed
- view `CoreSymbol/read` changed; required +[] -[symbolGroup]
- view `CoreSymbol/summary` changed; excluded +[] -[symbolGroup]
- example `btcusd` changed
- example `eurusd` changed
- reaches 6 endpoint(s); caused by `c1`, `c2`, `c3`

### Changes

| ID | Operation | Files | Reach |
| --- | --- | --- | --- |
| `c1` | removeField | 3 | 6 endpoint(s) |
| `c2` | setExample | 1 | 0 endpoint(s) |
| `c3` | setExample | 1 | 0 endpoint(s) |
| `c4` | jsonPatch (low-level) | 1 | 6 endpoint(s) |

<details><summary>Low-level changes as before/after</summary>

- `c4` `shared/enums/SymbolGroupKind.yaml`: ```{"type":"string","enum":["fx","metals","crypto"]}``` → ```null```

</details>

<details><summary>ER diagram after</summary>

```mermaid
erDiagram
  CoreSymbol {
    integer id
    string name
    string baseAsset
    string quoteAsset
    integer volumeDigits
    integer priceDigits
    integer scheduleId FK
    integer updatedAt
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
