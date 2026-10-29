## BENCH-2: Symbol names may be up to 128 characters

Migration `BENCH-2-symbol-name-128` on base `000000` (applies as `000001`). 1 changes, 6 endpoints changed, 0 added, 0 removed, 6 breaking, 1 entities changed.

### Breaking changes and new versions

- **breaking** `GET /api/v1/core/symbols` (changes `c1`)
- **breaking** `GET /api/v1/core/symbols/{symbol_id}` (changes `c1`)
- **breaking** `GET /api/v1/lps/{lp_id}/symbols` (changes `c1`)
- **breaking** `POST /api/v1/core/symbols` (changes `c1`)
- **breaking** `POST /api/v1/lps/{lp_id}/symbols` (changes `c1`)
- **breaking** `PUT /api/v1/core/symbols/{symbol_id}` (changes `c1`)

### Endpoints

| Endpoint | Status | Class | Changes | Caused by |
| --- | --- | --- | --- | --- |
| `GET /api/v1/core/symbols` | changed | breaking | replace `name/maxLength` (breaking) | `c1` |
| `GET /api/v1/core/symbols/{symbol_id}` | changed | breaking | replace `name/maxLength` (breaking) | `c1` |
| `GET /api/v1/lps/{lp_id}/symbols` | changed | breaking | replace `name/maxLength` (breaking) | `c1` |
| `POST /api/v1/core/symbols` | changed | breaking | replace `name/maxLength` (non-breaking)<br>replace `name/maxLength` (breaking) | `c1` |
| `POST /api/v1/lps/{lp_id}/symbols` | changed | breaking | replace `name/maxLength` (breaking) | `c1` |
| `PUT /api/v1/core/symbols/{symbol_id}` | changed | breaking | replace `name/maxLength` (non-breaking)<br>replace `name/maxLength` (breaking) | `c1` |

### Model

#### CoreSymbol (changed)

- field `name` loosened (maxLength)
- reaches 6 endpoint(s); caused by `c1`

### Changes

| ID | Operation | Files | Reach |
| --- | --- | --- | --- |
| `c1` | loosenField | 1 | 6 endpoint(s) |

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
