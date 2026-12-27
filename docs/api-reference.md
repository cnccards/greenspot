# Green Spot API reference

This page lists every `/api` route on the Green Spot server. It is generated from `server.js`, so it shows what the code does today. Regenerate it after adding or changing routes.

## Before you call the API

- **Format:** send and read JSON. Errors come back as `{ "error": "plain message" }` with a 4xx or 5xx status.
- **Staff sign-in:** send the staff session token as `Authorization: Bearer <token>`, or the admin key as `X-Admin-Token`. Each route needs a permission (for example `sell`, `reports_view`, `stock_edit`). A login without it gets a 403.
- **Shopper sign-in:** `Authorization: Bearer <shopper token>` from `/api/account/login`. Shoppers see only their own orders and questions.
- **Grower sign-in:** `Authorization: Bearer <grower token>` for the grower portal routes.
- **Green Spot support:** the support key (`ADMIN_TOKEN`) is held only by Green Spot. It can call staff routes with full permissions, and it also opens the `/api/v1/cs/*` routes and setup confirmations. Set `SUPPORT_ACCESS=off` to turn off the staff-route access. Store staff never receive this key.
- **One store at a time:** store routes take the store from `storeId` in the query or body, or the `X-Store-Id` header. A login sees only the stores it is allowed to work in. A request for another store returns 403.
- **Public routes** need no sign-in. They show only what a shopper may see: open stores, lab-cleared in-stock products, and confirmed prices.
- **Demo:** in demo mode, `/api/demo/*` routes set up sample data. They never send real email or state reports.

## Routes

`(#)` in a path is a number, such as a store or order id.

### /api/account

| Method | Path | Who can call it |
|---|---|---|
| POST | `/api/account/forgot` | public |
| GET | `/api/account/issues` | shopper login |
| POST | `/api/account/issues` | shopper login |
| POST | `/api/account/login` | public |
| POST | `/api/account/logout` | shopper login |
| GET | `/api/account/me` | shopper login |
| GET | `/api/account/options` | public |
| GET | `/api/account/orders` | shopper login |
| POST | `/api/account/orders` | shopper login |
| POST | `/api/account/orders/:id(#)/arrived` | shopper login |
| POST | `/api/account/orders/:id(#)/cancel` | shopper login |
| POST | `/api/account/orders/:id(#)/on-the-way` | shopper login |
| POST | `/api/account/orders/:id(#)/reorder` | shopper login |
| PUT | `/api/account/preferences` | shopper login |
| POST | `/api/account/register` | public |
| POST | `/api/account/reset` | public |
| GET | `/api/account/stores` | public |

### /api/campaigns

| Method | Path | Who can call it |
|---|---|---|
| GET | `/api/campaigns` | staff login, permission: customers_edit |
| POST | `/api/campaigns` | staff login, permission: customers_edit |

### /api/grower

| Method | Path | Who can call it |
|---|---|---|
| POST | `/api/grower/activate` | public |
| GET | `/api/grower/listings` | grower login |
| POST | `/api/grower/listings` | grower login |
| PUT | `/api/grower/listings/:id(#)` | grower login |
| POST | `/api/grower/login` | public |
| POST | `/api/grower/logout` | public |
| GET | `/api/grower/lots` | public |
| POST | `/api/grower/lots` | staff login, permission: stock_edit |
| GET | `/api/grower/me` | grower login |
| GET | `/api/grower/offers` | grower login |
| POST | `/api/grower/offers` | grower login |
| GET | `/api/grower/sell-through` | grower login |
| GET | `/api/grower/requests` | grower login |
| PUT | `/api/grower/requests/:id(#)/decision` | grower login |
| GET | `/api/grower/specials` | grower login |
| POST | `/api/grower/specials` | grower login |
| GET | `/api/grower/store-products` | grower login |
| GET | `/api/grower/stores` | grower login |

### /api/here

| Method | Path | Who can call it |
|---|---|---|
| POST | `/api/here` | public |

### /api/loyalty

| Method | Path | Who can call it |
|---|---|---|
| GET | `/api/loyalty/:customer` | staff login |

### /api/marketing

| Method | Path | Who can call it |
|---|---|---|
| GET | `/api/marketing/insights` | staff login, permission: customers_edit |

### /api/note

| Method | Path | Who can call it |
|---|---|---|
| GET | `/api/note` | public |

### /api/orders

| Method | Path | Who can call it |
|---|---|---|
| GET | `/api/orders` | staff login |
| POST | `/api/orders` | staff login, permission: pickup |
| POST | `/api/orders/arrive` | staff login, permission: pickup |

### /api/segments

| Method | Path | Who can call it |
|---|---|---|
| GET | `/api/segments` | staff login, permission: customers_edit |

### /api/v1

| Method | Path | Who can call it |
|---|---|---|
| GET | `/api/v1/access-changes` | staff login, permission: roles_manage |
| POST | `/api/v1/ai/ask` | staff login, permission: reports_view |
| POST | `/api/v1/ai/offers` | staff login |
| GET | `/api/v1/ai/reorder-draft` | staff login, permission: reports_view |
| GET | `/api/v1/ai/suggestions` | staff login |
| GET | `/api/v1/backup` | staff login, permission: stores_manage |
| GET | `/api/v1/cash/close` | staff login, permission: sell |
| POST | `/api/v1/cash/close` | staff login, permission: sell |
| POST | `/api/v1/checkout` | staff login, permission: sell |
| POST | `/api/v1/compliance/anchor` | staff login, permission: reports_view |
| POST | `/api/v1/compliance/check` | staff login |
| GET | `/api/v1/compliance/inspector-pack` | staff login, permission: reports_view |
| GET | `/api/v1/compliance/queue` | staff login, permission: reports_view |
| GET | `/api/v1/compliance/queue.csv` | staff login, permission: reports_view |
| GET | `/api/v1/compliance/records` | staff login, permission: reports_view |
| GET | `/api/v1/compliance/records.csv` | staff login, permission: reports_view |
| GET | `/api/v1/compliance/records/verify` | staff login, permission: reports_view |
| POST | `/api/v1/compliance/sandbox` | staff login |
| POST | `/api/v1/compliance/send` | staff login, permission: settings_manage |
| POST | `/api/v1/compliance/send` | staff login, permission: stores_manage |
| GET | `/api/v1/cs/demo-requests` | Green Spot support |
| GET | `/api/v1/cs/issues` | Green Spot support |
| POST | `/api/v1/cs/issues/:id(#)/reply` | Green Spot support |
| GET | `/api/v1/cs/open-items` | Green Spot support |
| PUT | `/api/v1/cs/open-items/:id` | Green Spot support |
| GET | `/api/v1/cs/overview` | Green Spot support |
| POST | `/api/v1/cs/rule-alerts/email` | Green Spot support |
| POST | `/api/v1/cs/rules/copy` | Green Spot support |
| GET | `/api/v1/cs/setup` | Green Spot support |
| PUT | `/api/v1/cs/setup/:id(#)/:item/confirm` | Green Spot support |
| GET | `/api/v1/customers` | staff login |
| POST | `/api/v1/customers/import` | staff login, permission: customers_edit |
| GET | `/api/v1/customers/:id(#)` | staff login |
| GET | `/api/v1/customers/:id(#)/loyalty` | staff login |
| GET | `/api/v1/customers/duplicates` | staff login |
| POST | `/api/v1/customers/merge` | staff login, permission: customers_edit |
| GET | `/api/v1/customers/segments` | staff login, permission: reports_view |
| GET | `/api/v1/dashboard` | staff login |
| PUT | `/api/v1/data/demo` | staff login, permission: sample_data_manage |
| GET | `/api/v1/data/status` | staff login |
| GET | `/api/v1/deals` | staff login, permission: customers_edit |
| POST | `/api/v1/deals/redeem` | staff login, permission: sell |
| POST | `/api/v1/deals/specials` | staff login, permission: customers_edit |
| GET | `/api/v1/delivery` | staff login, permission: pickup |
| GET | `/api/v1/delivery/log` | staff login, permission: reports_view |
| POST | `/api/v1/demo-requests` | public |
| GET | `/api/v1/discounts` | staff login |
| POST | `/api/v1/discounts` | staff login, permission: discounts_edit |
| PUT | `/api/v1/discounts/:id` | staff login, permission: discounts_edit |
| POST | `/api/v1/discounts/preview` | staff login |
| POST | `/api/v1/gift-cards` | staff login, permission: sell |
| GET | `/api/v1/gift-cards/:code` | staff login, permission: sell |
| GET | `/api/v1/grower-specials` | staff login, permission: stores_manage |
| POST | `/api/v1/grower-specials` | Green Spot support |
| PUT | `/api/v1/grower-specials/:id(#)/decision` | staff login, permission: stores_manage |
| GET | `/api/v1/grower/offers` | staff login |
| POST | `/api/v1/grower/offers/:id(#)/accept` | staff login, permission: stock_edit |
| GET | `/api/v1/growers` | Green Spot support |
| POST | `/api/v1/growers` | Green Spot support |
| PUT | `/api/v1/growers/:id(#)/approve` | Green Spot support |
| POST | `/api/v1/growers/:id(#)/invite` | Green Spot support |
| GET | `/api/v1/health` | public |
| GET | `/api/v1/inventory` | staff login |
| POST | `/api/v1/inventory` | staff login, permission: stock_edit |
| GET | `/api/v1/inventory/:id` | staff login |
| PUT | `/api/v1/inventory/:id(#)/lab` | staff login, permission: stock_edit |
| PUT | `/api/v1/inventory/:id(#)/menu` | staff login, permission: stock_edit |
| POST | `/api/v1/inventory/import` | staff login, permission: stock_edit |
| POST | `/api/v1/inventory/import/check` | staff login, permission: stock_edit |
| POST | `/api/v1/inventory/tag` | staff login, permission: stock_edit |
| GET | `/api/v1/lots/awaiting-lab` | staff login, permission: stock_edit |
| GET | `/api/v1/orders` | staff login |
| POST | `/api/v1/orders/:id(#)/cancel` | staff login, permission: pickup |
| POST | `/api/v1/orders/:id(#)/dispatch` | staff login, permission: pickup |
| POST | `/api/v1/orders/:id(#)/fulfil` | staff login, permission: pickup |
| POST | `/api/v1/orders/:id(#)/no-show` | staff login, permission: pickup |
| POST | `/api/v1/orders/:id(#)/ready` | staff login, permission: pickup |
| GET | `/api/v1/orders/:id(#)/receipt` | staff login |
| POST | `/api/v1/orders/:id(#)/return` | staff login, permission: refunds |
| POST | `/api/v1/orders/:id(#)/void` | staff login, permission: refunds |
| GET | `/api/v1/payment-providers` | staff login, permission: settings_manage |
| POST | `/api/v1/phone-ai/ask` | staff login, permission: reports_view |
| POST | `/api/v1/phone-ai/inbound` | public |
| GET | `/api/v1/phone-ai/status` | staff login, permission: reports_view |
| GET | `/api/v1/public/stores` | public |
| GET | `/api/v1/public/stores/:id(#)/menu` | public |
| GET | `/api/v1/public/stores/:id(#)/pickup-slots` | public |
| GET | `/api/v1/purchase-orders` | staff login, permission: reports_view |
| POST | `/api/v1/purchase-orders` | staff login, permission: stock_edit |
| PUT | `/api/v1/purchase-orders/:id(#)/status` | staff login, permission: stock_edit |
| GET | `/api/v1/reorder` | staff login, permission: reports_view |
| GET | `/api/v1/reports/fields` | staff login |
| GET | `/api/v1/reports/leadership` | staff login, permission: reports_view |
| GET | `/api/v1/reports/medical-log.csv` | staff login, permission: reports_view |
| GET | `/api/v1/reports/sales` | staff login, permission: reports_view |
| POST | `/api/v1/reports/send-weekly` | public |
| GET | `/api/v1/reports/summary` | staff login, permission: reports_view |
| POST | `/api/v1/reports/summary/email` | staff login |
| GET | `/api/v1/reports/weekly/preview` | staff login, permission: reports_view |
| POST | `/api/v1/reports/weekly/send-now` | staff login, permission: reports_view |
| GET | `/api/v1/returns` | staff login, permission: refunds |
| PUT | `/api/v1/returns/:id(#)/card-refund` | staff login, permission: refunds |
| POST | `/api/v1/roi` | staff login |
| GET | `/api/v1/roles` | staff login |
| POST | `/api/v1/roles` | staff login, permission: roles_manage |
| DELETE | `/api/v1/roles/:id` | staff login, permission: roles_manage |
| PUT | `/api/v1/roles/:id` | staff login, permission: roles_manage |
| GET | `/api/v1/session` | staff login |
| POST | `/api/v1/session/forgot` | public |
| POST | `/api/v1/session/login` | public |
| POST | `/api/v1/session/logout` | staff login |
| POST | `/api/v1/session/reset` | public |
| GET | `/api/v1/settings` | staff login |
| PUT | `/api/v1/settings/:section` | staff login, permission: settings_manage |
| POST | `/api/v1/settings/:section/test` | staff login, permission: settings_manage |
| POST | `/api/v1/setup` | public |
| GET | `/api/v1/setup/status` | public |
| GET | `/api/v1/shadow/daily` | staff login, permission: reports_view |
| POST | `/api/v1/shadow/daily` | staff login, permission: stores_manage |
| GET | `/api/v1/shadow/report` | staff login, permission: reports_view |
| POST | `/api/v1/shadow/sales` | staff login, permission: stores_manage |
| GET | `/api/v1/staff` | staff login, permission: staff_manage |
| POST | `/api/v1/staff` | staff login, permission: staff_manage |
| PUT | `/api/v1/staff/:id(#)` | staff login, permission: staff_manage |
| GET | `/api/v1/state-facts/:code` | staff login |
| GET | `/api/v1/status` | public |
| GET | `/api/v1/store` | staff login |
| PUT | `/api/v1/store` | staff login, permission: stores_manage |
| GET | `/api/v1/store-setup/:id(#)` | staff login, permission: settings_manage |
| PUT | `/api/v1/store-setup/:id(#)/:item` | staff login, permission: settings_manage |
| GET | `/api/v1/stores` | staff login |
| POST | `/api/v1/stores` | staff login, permission: stores_manage |
| PUT | `/api/v1/stores/:id(#)` | staff login, permission: stores_manage |
| GET | `/api/v1/stores/:id(#)/controls` | staff login |
| PUT | `/api/v1/stores/:id(#)/controls` | staff login, permission: stores_manage |
| GET | `/api/v1/stores/:id(#)/day-lock` | staff login, permission: sell |
| PUT | `/api/v1/stores/:id(#)/day-lock` | staff login, permission: stores_manage |
| PUT | `/api/v1/stores/:id(#)/deals` | staff login, permission: discounts_edit |
| PUT | `/api/v1/stores/:id(#)/features` | Green Spot support |
| GET | `/api/v1/stores/:id(#)/grower-codes` | staff login, permission: stores_manage |
| PUT | `/api/v1/stores/:id(#)/grower-codes` | staff login, permission: stores_manage |
| GET | `/api/v1/stores/:id(#)/hours` | staff login, permission: stores_manage |
| PUT | `/api/v1/stores/:id(#)/hours` | staff login, permission: stores_manage |
| PUT | `/api/v1/stores/:id(#)/payment-provider` | staff login, permission: settings_manage |
| GET | `/api/v1/stores/:id(#)/readiness` | staff login |
| PUT | `/api/v1/stores/:id(#)/rules` | Green Spot support |
| GET | `/api/v1/stores/:id(#)/status` | staff login |
| PUT | `/api/v1/stores/:id(#)/tracking` | staff login, permission: stores_manage |
| GET | `/api/v1/summary-recipients` | staff login, permission: stores_manage |
| PUT | `/api/v1/summary-recipients` | staff login, permission: stores_manage |
| GET | `/api/v1/support-grants` | staff login, permission: roles_manage |
| POST | `/api/v1/support-grants` | staff login, permission: roles_manage |
| DELETE | `/api/v1/support-grants/:id(#)` | staff login, permission: roles_manage |
| GET | `/api/v1/support-issues` | staff login |
| POST | `/api/v1/support-issues` | staff login |
| POST | `/api/v1/support-issues/:id(#)/reply` | staff login, permission: customers_edit |
| GET | `/api/v1/support-promise` | public |
| POST | `/api/v1/support/redeem` | public |
| POST | `/api/public/stay-in-touch` | public, rate limited |
| GET | `/api/v1/switch-check` | staff login, permission: roles_manage |
| POST | `/api/v1/switch/time` | staff login |
| GET | `/api/v1/wholesale/listings` | staff login, permission: stock_edit |
| POST | `/api/v1/wholesale/listings` | Green Spot support |
| GET | `/api/v1/wholesale/requests` | staff login, permission: stock_edit |
| POST | `/api/v1/wholesale/requests` | staff login, permission: stock_edit |
| PUT | `/api/v1/wholesale/requests/:id(#)/decision` | Green Spot support |

