## Changelog

From the start to `HEAD`.

### `SHOP-1`: `Add the archived order status` (`<sha:shop-1>`)

- **breaking**: `GET /orders` (`listOrders`) changed
  - response `200` → `items[]` → `status`: enum value `archived` added (**breaking**)
- **breaking**: `GET /orders/{orderId}` (`getOrder`) changed
  - response `200` → `status`: enum value `archived` added (**breaking**)
- **breaking**: `POST /orders` (`createOrder`) changed
  - response `201` → `status`: enum value `archived` added (**breaking**)
- New endpoint versions: `listOrders v1.1`, `getOrder v1.1`, `createOrder v1.1`
- Model `types/OrderStatus.yaml`: `v1.0` → `v2.0` (major)

### `SHOP-2`: `Describe amounts, cancel orders, deprecate the order list` (`<sha:shop-2>`)

- non-breaking: `DELETE /orders/{orderId}` (`cancelOrder`) added
  - endpoint: added (non-breaking)
- documentation: `GET /orders` (`listOrders`) deprecated
  - `deprecated`: added (documentation)
- documentation: `GET /orders/{orderId}` (`getOrder`) changed
  - response `200` → `total` → `amount` → `description`: added (documentation)
- documentation: `POST /orders` (`createOrder`) changed
  - request → `total` → `amount` → `description`: added (documentation)
  - response `201` → `total` → `amount` → `description`: added (documentation)
- New endpoint versions: `cancelOrder v1.0`, `listOrders v1.2`, `getOrder v1.2`, `createOrder v1.2`
- Added: `DELETE /orders/{orderId}`
- Deprecated: `GET /orders`

### `SHOP-3`: `Rename getOrder to fetchOrder, drop order cancelling, relax the summary rule` (`<sha:shop-3>`)

- **breaking**: `DELETE /orders/{orderId}` (`cancelOrder`) removed
  - endpoint: removed (**breaking**)
- **breaking**: `GET /orders/{orderId}` (`fetchOrder`) changed
  - `operationId`: changed from `getOrder` to `fetchOrder` (**breaking**)
- New endpoint versions: `listOrders v1.3`, `fetchOrder v1.3`
- Removed: `DELETE /orders/{orderId}`
- Resolution: `SHOP-3` `c0ffee000001` (K1) `api/orders/listOrders.yaml` `/responses/400/description`: took the target's value (none); note `Kept the wording of the target`
