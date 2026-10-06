## BENCH-1: Creating a core symbol accepts at most 5 price digits

Migration `BENCH-1-create-price-digits` on base `000000` (applies as `000001`). 1 changes, 1 endpoints changed, 0 added, 0 removed, 1 breaking, 1 entities changed.

### Breaking changes and new versions

- **breaking** `POST /api/v1/core/symbols` (changes `c1`)

### Endpoints

| Endpoint | Status | Class | Changes | Caused by |
| --- | --- | --- | --- | --- |
| `POST /api/v1/core/symbols` | changed | breaking | replace `priceDigits/maximum` (breaking) | `c1` |

### Model

#### CoreSymbol (changed)

- view `CoreSymbol/create` changed
- reaches 1 endpoint(s); caused by `c1`

### Changes

| ID | Operation | Files | Reach |
| --- | --- | --- | --- |
| `c1` | tightenInView | 1 | 1 endpoint(s) |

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

Derived: 2 revision stamps, 1 endpoints with a changed resolved body.
