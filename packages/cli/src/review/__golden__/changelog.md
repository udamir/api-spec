## Changelog

From the start to `HEAD`.

### `SHOP-1`: `Add the archived order status` (`<sha:shop-1>`)

- **breaking**: `GET /orders` (`listOrders`) changed, now `v1.1`
  - response `200` → `items[]` → `status`: enum value `archived` added (**breaking**)
- **breaking**: `GET /orders/{orderId}` (`getOrder`) changed, now `v1.1`
  - response `200` → `status`: enum value `archived` added (**breaking**)
- **breaking**: `POST /orders` (`createOrder`) changed, now `v1.1`
  - response `201` → `status`: enum value `archived` added (**breaking**)
- Model `types/OrderStatus.yaml`: `v1.0` → `v2.0` (major)

### `SHOP-2`: `Describe amounts, cancel orders, deprecate the order list` (`<sha:shop-2>`)

- non-breaking: `DELETE /orders/{orderId}` (`cancelOrder`) added, now `v1.0`
- documentation: `GET /orders` (`listOrders`) deprecated, now `v1.2`
- documentation: `GET /orders/{orderId}` (`getOrder`) changed, now `v1.2`
  - response `200` → `total` → `amount` → `description`: added (documentation)
- documentation: `POST /orders` (`createOrder`) changed, now `v1.2`
  - request → `total` → `amount` → `description`: added (documentation)
  - response `201` → `total` → `amount` → `description`: added (documentation)
- Added: `DELETE /orders/{orderId}`
- Deprecated: `GET /orders`

### `SHOP-3`: `Rename getOrder to fetchOrder, drop order cancelling, relax the summary rule` (`<sha:shop-3>`)

- **breaking**: `DELETE /orders/{orderId}` (`cancelOrder`) removed
- **breaking**: `GET /orders/{orderId}` (`fetchOrder`) changed, now `v1.3`
  - `operationId`: changed from `getOrder` to `fetchOrder` (**breaking**)
- Removed: `DELETE /orders/{orderId}`
- Endpoint revisions without an API change: `listOrders v1.3`
- Resolution: `SHOP-3` `c0ffee000001` (K1) `api/orders/listOrders.yaml` `/responses/400/description`: took the target's value (no API change); the target's change came from `SHOP-2`; note `Kept the wording of the target`
