## API diff

Base `<sha:init>` (`<sha:init>`) → head `<sha:shop-3>` (`<sha:shop-3>`): complete.

### 1. Verdict

**Breaking: 0 endpoints added, 0 removed, 3 changed (1 deprecated).**

- Highest class: **breaking**
- Approval required: **yes** (policy change, major model version)

### 2. Migrations

- Recorded-change verification (RV-016): not computed in this build.
- `SHOP-1`: `Add the archived order status`
- `SHOP-2`: `Describe amounts, cancel orders, deprecate the order list`
- `SHOP-3`: `Rename getOrder to fetchOrder, drop order cancelling, relax the summary rule`

### 3. Policy and provenance

- lint: `aspec.yaml` `/lint` added `{"severities":{"OA-011":"off"}}` (approval required)
- marker: `api/orders/listOrders.yaml` `/responses/400/x-aspec-response` removed `BadRequest` (approval required)

### 4. Models

| Model | Version | Move | Endpoints |
| --- | --- | --- | --- |
| `types/OrderStatus.yaml` | `v1.0` → `v2.0` | **major**, code owner | 3 |

#### `types/OrderStatus.yaml`

- `/enum/[=archived]`: loosened (request non-breaking, response breaking)
- Recorded by `SHOP-1` (`v2.0`): `add /enum/-`
- Reaches 3: `createOrder`, `fetchOrder`, `listOrders`
- Cascade: 2 endpoint files moved their reference: `api/orders/createOrder.yaml`, `api/orders/listOrders.yaml`

### 5. Copy groups and response groups

#### Copy group `Money`

- Same change in (2): `createOrder` `/requestBody/content/application~1json/schema/properties/total`, `createOrder` `/responses/201/content/application~1json/schema/properties/total`
  - `/properties/amount/description` added `Amount in cents`
- Changed differently in (1): `fetchOrder` `/responses/200/content/application~1json/schema/properties/total`
  - `/properties/amount/description` added `Amount`
- Not updated (1): `listOrders` `/responses/200/content/application~1json/schema/properties/items/items/properties/total`

#### Response group `BadRequest`

- Removed (1): `listOrders` `/responses/400`

### 6. Endpoints

#### `GET /orders` (`listOrders`): deprecated, **breaking**

- `deprecated`: added (documentation)
- response `200` → `items[]` → `status`: enum value `archived` added (**breaking**)
- Groups: `BadRequest`
- New versions: `listOrders` `v1.1` (`SHOP-1`), `listOrders` `v1.2` (`SHOP-2`), `listOrders` `v1.3` (`SHOP-3`)

#### `GET /orders/{orderId}` (`fetchOrder`): changed, **breaking**

- `operationId`: changed from `getOrder` to `fetchOrder` (**breaking**)
- response `200` → `status`: enum value `archived` added (**breaking**)
- response `200` → `total` → `amount` → `description`: added (documentation)
- Groups: `Money`
- New versions: `fetchOrder` `v1.1` (`SHOP-1`), `fetchOrder` `v1.2` (`SHOP-2`), `fetchOrder` `v1.3` (`SHOP-3`)

#### `POST /orders` (`createOrder`): changed, **breaking**

- request → `total` → `amount` → `description`: added (documentation)
- response `201` → `status`: enum value `archived` added (**breaking**)
- response `201` → `total` → `amount` → `description`: added (documentation)
- Groups: `Money`
- New versions: `createOrder` `v1.1` (`SHOP-1`), `createOrder` `v1.2` (`SHOP-2`)

#### Document

- Files: `openapi.yaml`

### 7. Renames and moves

- operation `getOrder` → `fetchOrder` (`api/orders/getOrder.yaml` → `api/orders/fetchOrder.yaml`): generated clients change a name or path.

### 8. Decisions

- `SHOP-3` `c0ffee000001` (K1) `api/orders/listOrders.yaml` `/responses/400/description`: took the target's value (**breaking**); note `Kept the wording of the target`

### 9. Unclassified

None.
