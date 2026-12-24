# Green Spot API routes

Generated from server.js by `node scripts/list-routes.js`. Do not edit by hand.

| Method | Path | Who can call it |
| --- | --- | --- |
| GET | `/api/v1/support-promise` | Public |
| GET | `/api/v1/status` | Public |
| GET | `/api/v1/switch-check` | Staff login, permission: roles_manage |
| GET | `/api/v1/health` | Public |
| GET | `/api/v1/inventory` | Staff login |
| GET | `/api/v1/inventory/:id` | Staff login |
| POST | `/api/v1/inventory/import/check` | Staff login, permission: stock_edit |
| POST | `/api/v1/inventory/import` | Staff login, permission: stock_edit |
| POST | `/api/v1/inventory` | Staff login, permission: stock_edit |
| GET | `/api/v1/customers` | Staff login |
| GET | `/api/v1/customers/:id(\#+)` | Staff login |
| GET | `/api/v1/compliance/records` | Staff login, permission: reports_view |
| GET | `/api/v1/compliance/inspector-pack` | Staff login, permission: reports_view |
| GET | `/api/v1/compliance/records/verify` | Staff login, permission: reports_view |
| GET | `/api/v1/compliance/records.csv` | Staff login, permission: reports_view |
| GET | `/api/v1/reports/medical-log.csv` | Staff login, permission: reports_view |
| POST | `/api/v1/inventory/tag` | Staff login, permission: stock_edit |
| PUT | `/api/v1/inventory/:id(\#+)/menu` | Staff login, permission: stock_edit |
| PUT | `/api/v1/stores/:id(\#+)/deals` | Staff login, permission: stores_manage |
| GET | `/api/v1/public/stores` | Public |
| GET | `/api/v1/public/stores/:id(\#+)/menu` | Public |
| GET | `/api/v1/public/stores/:id(\#+)/pickup-slots` | Public |
| GET | `/api/v1/stores/:id(\#+)/hours` | Staff login, permission: stores_manage |
| GET | `/api/v1/stores/:id(\#+)/status` | Staff login |
| PUT | `/api/v1/stores/:id(\#+)/hours` | Staff login, permission: stores_manage |
| GET | `/api/v1/data/status` | Staff login |
| PUT | `/api/v1/data/demo` | Staff login, permission: sample_data_manage |
| POST | `/api/v1/checkout` | Staff login, permission: sell |
| POST | `/api/v1/orders/:id(\#+)/return` | Staff login, permission: sell |
| PUT | `/api/v1/returns/:id(\#+)/card-refund` | Staff login, permission: sell |
| GET | `/api/v1/returns` | Staff login, permission: sell |
| GET | `/api/v1/orders` | Staff login |
| GET | `/api/v1/orders/:id(\#+)/receipt` | Staff login |
| POST | `/api/v1/compliance/check` | Staff login |
| GET | `/api/v1/ai/suggestions` | Staff login |
| POST | `/api/v1/orders/:id(\#+)/void` | Staff login, permission: sell |
| POST | `/api/v1/phone-ai/inbound` | Public |
| GET | `/api/v1/customers/segments` | Staff login, permission: reports_view |
| POST | `/api/account/orders/:id(\#+)/reorder` | Public |
| GET | `/api/v1/growers` | Green Spot admin |
| POST | `/api/v1/growers` | Green Spot admin |
| PUT | `/api/v1/growers/:id(\#+)/approve` | Green Spot admin |
| POST | `/api/v1/grower-specials` | Green Spot admin |
| GET | `/api/v1/grower-specials` | Staff login, permission: stores_manage |
| PUT | `/api/v1/grower-specials/:id(\#+)/decision` | Staff login, permission: stores_manage |
| POST | `/api/v1/wholesale/listings` | Green Spot admin |
| GET | `/api/v1/wholesale/listings` | Staff login, permission: stock_edit |
| POST | `/api/v1/wholesale/requests` | Staff login, permission: stock_edit |
| GET | `/api/v1/wholesale/requests` | Staff login, permission: stock_edit |
| PUT | `/api/v1/wholesale/requests/:id(\#+)/decision` | Green Spot admin |
| POST | `/api/v1/growers/:id(\#+)/invite` | Green Spot admin |
| POST | `/api/grower/activate` | Public |
| POST | `/api/grower/login` | Public |
| POST | `/api/grower/logout` | Public |
| GET | `/api/grower/me` | Public |
| GET | `/api/grower/stores` | Public |
| GET | `/api/grower/store-products` | Public |
| PUT | `/api/v1/stores/:id(\#+)/grower-codes` | Staff login, permission: stores_manage |
| GET | `/api/v1/stores/:id(\#+)/grower-codes` | Staff login, permission: stores_manage |
| GET | `/api/grower/listings` | Public |
| POST | `/api/grower/listings` | Public |
| PUT | `/api/grower/listings/:id(\#+)` | Public |
| GET | `/api/grower/requests` | Public |
| PUT | `/api/grower/requests/:id(\#+)/decision` | Public |
| POST | `/api/grower/specials` | Public |
| GET | `/api/grower/specials` | Public |
| GET | `/api/v1/payment-providers` | Staff login, permission: settings_manage |
| PUT | `/api/v1/stores/:id(\#+)/payment-provider` | Staff login, permission: settings_manage |
| GET | `/api/v1/phone-ai/status` | Staff login, permission: reports_view |
| POST | `/api/v1/phone-ai/ask` | Staff login, permission: reports_view |
| POST | `/api/v1/ai/ask` | Staff login, permission: reports_view |
| GET | `/api/v1/purchase-orders` | Staff login, permission: reports_view |
| POST | `/api/v1/purchase-orders` | Staff login, permission: stock_edit |
| PUT | `/api/v1/purchase-orders/:id(\#+)/status` | Staff login, permission: stock_edit |
| GET | `/api/v1/ai/reorder-draft` | Staff login, permission: reports_view |
| POST | `/api/v1/ai/offers` | Staff login |
| GET | `/api/v1/settings` | Staff login |
| PUT | `/api/v1/settings/:section` | Staff login, permission: settings_manage |
| POST | `/api/v1/settings/:section/test` | Staff login, permission: settings_manage |
| GET | `/api/v1/delivery` | Staff login, permission: pickup |
| GET | `/api/v1/delivery/log` | Staff login, permission: reports_view |
| GET | `/api/account/stores` | Public |
| GET | `/api/grower/lots` | Public |
| POST | `/api/grower/lots` | Staff login, permission: stock_edit |
| POST | `/api/grower/offers` | Public |
| GET | `/api/grower/offers` | Public |
| GET | `/api/v1/grower/offers` | Staff login |
| GET | `/api/v1/lots/awaiting-lab` | Staff login, permission: stock_edit |
| PUT | `/api/v1/inventory/:id(\#+)/lab` | Staff login, permission: stock_edit |
| POST | `/api/v1/grower/offers/:id(\#+)/accept` | Staff login, permission: stock_edit |
| GET | `/api/note` | Public |
| GET | `/api/loyalty/:customer` | Staff login |
| GET | `/api/segments` | Staff login |
| POST | `/api/campaigns` | Staff login |
| GET | `/api/campaigns` | Staff login |
| GET | `/api/marketing/insights` | Staff login |
| GET | `/api/v1/deals` | Staff login |
| POST | `/api/v1/deals/specials` | Staff login |
| POST | `/api/v1/deals/redeem` | Staff login |
| POST | `/api/orders` | Staff login, permission: pickup |
| POST | `/api/orders/arrive` | Staff login, permission: pickup |
| GET | `/api/orders` | Staff login |
| GET | `/api/v1/discounts` | Staff login |
| POST | `/api/v1/discounts` | Staff login, permission: discounts_edit |
| PUT | `/api/v1/discounts/:id` | Staff login, permission: discounts_edit |
| POST | `/api/v1/discounts/preview` | Staff login |
| GET | `/api/v1/customers/duplicates` | Staff login |
| POST | `/api/v1/customers/merge` | Staff login, permission: customers_edit |
| GET | `/api/v1/reports/fields` | Staff login |
| GET | `/api/v1/setup/status` | Public |
| GET | `/api/v1/state-facts/:code` | Staff login |
| POST | `/api/v1/setup` | Public |
| POST | `/api/v1/session/login` | Public |
| POST | `/api/v1/session/logout` | Staff login |
| GET | `/api/v1/session` | Staff login |
| GET | `/api/v1/access-changes` | Staff login, permission: roles_manage |
| GET | `/api/v1/roles` | Staff login |
| POST | `/api/v1/roles` | Staff login, permission: roles_manage |
| PUT | `/api/v1/roles/:id` | Staff login, permission: roles_manage |
| DELETE | `/api/v1/roles/:id` | Staff login, permission: roles_manage |
| GET | `/api/v1/staff` | Staff login, permission: staff_manage |
| POST | `/api/v1/staff` | Staff login, permission: staff_manage |
| PUT | `/api/v1/staff/:id(\#+)` | Staff login, permission: staff_manage |
| POST | `/api/v1/cs/rule-alerts/email` | Green Spot admin |
| GET | `/api/v1/cs/overview` | Green Spot admin |
| PUT | `/api/v1/stores/:id(\#+)/rules` | Green Spot admin |
| POST | `/api/v1/cs/rules/copy` | Green Spot admin |
| POST | `/api/v1/support-issues` | Staff login |
| GET | `/api/v1/support-issues` | Staff login |
| POST | `/api/v1/support-issues/:id(\#+)/reply` | Staff login |
| GET | `/api/v1/cs/issues` | Green Spot admin |
| POST | `/api/v1/cs/issues/:id(\#+)/reply` | Green Spot admin |
| GET | `/api/v1/store-setup/:id(\#+)` | Staff login, permission: settings_manage |
| PUT | `/api/v1/store-setup/:id(\#+)/:item` | Staff login, permission: settings_manage |
| GET | `/api/v1/cs/open-items` | Green Spot admin |
| PUT | `/api/v1/cs/open-items/:id` | Green Spot admin |
| GET | `/api/v1/cs/setup` | Green Spot admin |
| PUT | `/api/v1/cs/setup/:id(\#+)/:item/confirm` | Green Spot admin |
| PUT | `/api/v1/stores/:id(\#+)/features` | Green Spot admin |
| GET | `/api/v1/support-grants` | Staff login, permission: roles_manage |
| POST | `/api/v1/support-grants` | Staff login, permission: roles_manage |
| DELETE | `/api/v1/support-grants/:id(\#+)` | Staff login, permission: roles_manage |
| POST | `/api/v1/support/redeem` | Public |
| GET | `/api/v1/backup` | Staff login, permission: roles_manage |
| POST | `/api/v1/session/forgot` | Public |
| POST | `/api/v1/session/reset` | Public |
| POST | `/api/account/forgot` | Public |
| POST | `/api/account/reset` | Public |
| GET | `/api/v1/stores` | Staff login |
| POST | `/api/v1/stores` | Staff login, permission: stores_manage |
| PUT | `/api/v1/stores/:id(\#+)` | Staff login, permission: stores_manage |
| GET | `/api/v1/store` | Staff login |
| GET | `/api/v1/stores/:id(\#+)/readiness` | Staff login |
| PUT | `/api/v1/store` | Staff login, permission: stores_manage |
| POST | `/api/account/register` | Public |
| POST | `/api/account/login` | Public |
| PUT | `/api/account/preferences` | Public |
| POST | `/api/account/logout` | Public |
| GET | `/api/account/me` | Public |
| GET | `/api/account/orders` | Public |
| GET | `/api/account/options` | Public |
| POST | `/api/account/orders` | Public |
| POST | `/api/here` | Public |
| POST | `/api/account/orders/:id(\#+)/arrived` | Public |
| POST | `/api/account/orders/:id(\#+)/on-the-way` | Public |
| POST | `/api/v1/orders/:id(\#+)/ready` | Staff login, permission: pickup |
| POST | `/api/account/issues` | Public |
| GET | `/api/account/issues` | Public |
| POST | `/api/account/orders/:id(\#+)/cancel` | Public |
| POST | `/api/v1/orders/:id(\#+)/cancel` | Staff login, permission: pickup |
| POST | `/api/v1/orders/:id(\#+)/no-show` | Staff login, permission: pickup |
| POST | `/api/v1/orders/:id(\#+)/fulfil` | Staff login, permission: pickup |
| POST | `/api/v1/orders/:id(\#+)/dispatch` | Staff login, permission: pickup |
| GET | `/api/v1/dashboard` | Staff login |
| GET | `/api/v1/reports/sales` | Staff login, permission: reports_view |
| GET | `/api/v1/reports/summary` | Staff login, permission: reports_view |
| POST | `/api/v1/reports/summary/email` | Staff login, permission: reports_view |
| PUT | `/api/v1/stores/:id(\#+)/tracking` | Staff login, permission: stores_manage |
| POST | `/api/v1/shadow/daily` | Staff login, permission: stores_manage |
| GET | `/api/v1/shadow/daily` | Staff login, permission: reports_view |
| POST | `/api/v1/shadow/sales` | Staff login, permission: stores_manage |
| GET | `/api/v1/cash/close` | Staff login, permission: sell |
| POST | `/api/v1/cash/close` | Staff login, permission: sell |
| GET | `/api/v1/shadow/report` | Staff login, permission: reports_view |
| POST | `/api/v1/switch/time` | Staff login |
| POST | `/api/v1/compliance/sandbox` | Staff login |
| POST | `/api/v1/roi` | Staff login |
| POST | `/api/v1/compliance/send` | Staff login, permission: stores_manage |
| GET | `/api/v1/compliance/queue` | Staff login, permission: reports_view |
| GET | `/api/v1/compliance/queue.csv` | Staff login, permission: reports_view |
| POST | `/api/v1/compliance/send` | Staff login, permission: settings_manage |
| PUT | `/api/v1/summary-recipients` | Staff login, permission: reports_view |
| GET | `/api/v1/summary-recipients` | Staff login, permission: reports_view |
| POST | `/api/v1/compliance/anchor` | Staff login, permission: reports_view |
| POST | `/api/v1/reports/send-weekly` | Public |
| GET | `/api/v1/reorder` | Staff login, permission: reports_view |
| GET | `/api/v1/reports/leadership` | Staff login, permission: reports_view |
| POST | `/api/v1/demo-requests` | Public |
| GET | `/api/v1/cs/demo-requests` | Green Spot admin |
