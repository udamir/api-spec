## Changelog by endpoint

From the start to `HEAD`.

### `GET /orders` (`listOrders`)

- `v1.0` `BASELINE`
- `v1.1` `SHOP-1`: `Add the archived order status` (risky)
- `v1.2` `SHOP-2`: `Describe amounts, cancel orders, deprecate the order list` (deprecated)
- `v1.3` `SHOP-3`: `Rename getOrder to fetchOrder, drop order cancelling, relax the summary rule` (none)

### `GET /orders/{orderId}` (`fetchOrder`)

- `v1.0` `BASELINE`
- `v1.1` `SHOP-1`: `Add the archived order status` (risky)
- `v1.2` `SHOP-2`: `Describe amounts, cancel orders, deprecate the order list` (documentation)
- `v1.3` `SHOP-3`: `Rename getOrder to fetchOrder, drop order cancelling, relax the summary rule` (documentation)

### `POST /orders` (`createOrder`)

- `v1.0` `BASELINE`
- `v1.1` `SHOP-1`: `Add the archived order status` (risky)
- `v1.2` `SHOP-2`: `Describe amounts, cancel orders, deprecate the order list` (documentation)
