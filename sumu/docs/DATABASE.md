# قاعدة البيانات

يكتبه `pnpm db:docs` من القاعدة نفسها بعد تشغيل كل الترحيلات. لا تعدّله بيدك.

190 جدول، و328 علاقة. كل جدول لعب فيه `world_id`، والعلاقات مركّبة معه، فما يقدر سجل في عالم العرض يشير لسجل في عالم اللعب.

## القيود اللي تحمي من التكرار

هذي قيود داخل القاعدة نفسها، فتشتغل حتى لو تزامن طلبين أو عاملين.

| الجدول | القيد الفريد | يمنع |
| --- | --- | --- |
| `characters` | `(world_id, user_id)` | شخصية ثانية لنفس المستخدم لو انعاد طلب الإنشاء |
| `cards` | `cards_one_free_basic` | بطاقتين مجانية لنفس اللاعب |
| `ledger_transactions` | `(world_id, dedupe_key)` | قيد مالي ثاني لنفس الحدث، أياً كان مصدره |
| `ledger_transactions` | `(reversal_of)` | عكس نفس العملية مرتين |
| `ledger_postings` | `(account_id, account_version)` | قيدين متزامنين على نفس رصيد الحساب |
| `ledger_holds` | `(world_id, source_key)` | حجز نفس المبلغ مرتين لنفس السبب |
| `transfers` | `(sender_id, request_key)` | حوالة ثانية لو ضاع الرد وانعاد الطلب |
| `transfers` | `transfers_one_per_quote` | تأكيد نفس عرض التحويل مرتين |
| `task_assignments` | `(character_id, task_id, period_key)` | مكافأة المهمة مرتين بنفس الفترة |
| `notifications` | `(character_id, event_key)` | نفس الإشعار مرتين |
| `jobs` | `(dedupe_key)` | نفس الموعد المجدول مرتين من عاملين |
| `memberships` | `memberships_one_trial` | تجربة العضوية المجانية أكثر من مرة |
| `freelance_upgrades` | `(character_id, kind, level)` | دفع قيمة نفس مستوى الترقية مرتين |
| `enrolments` | `(character_id, course_id)` | التسجيل بنفس الدورة مرتين |
| `employment_contracts` | `employment_contracts_active` | عقدين فعالين بنفس فترة الدوام |
| `payroll_entries` | `(contract_id, period_key)` | راتب نفس اليوم مرتين |
| `company_payrolls` | `(company_id, period_key)` | صرف رواتب الشركة مرتين لنفس الموعد |
| `leases` | `leases_one_active` | مستأجرين لنفس العقار بنفس الوقت |
| `branches` | `branches_one_place` | فرعين بنفس المحل |
| `listings` | `listings_one_asset` | عرض نفس الأصل للبيع مرتين |
| `auctions` | `auctions_one_asset` | نفس الأصل بمزادين |
| `auction_bids` | `auction_bids_one_top` | فائزين بنفس المزاد |
| `fines` | `(world_id, source_key)` | مخالفتين لنفس الواقعة |
| `vehicles` | `(world_id, plate)` | لوحتين متشابهة |
| `flights` | `(airline_id, from_city, to_city, departs_at)` | نفس الرحلة مرتين |
| `banks` | `banks_one_per_owner` | بنكين لنفس المالك |
| `deposit_claims` | `(liquidation_id, character_id)` | تعويض نفس المودع مرتين بنفس التصفية |
| `credit_events` | `(world_id, source_key)` | تأثير نفس الحدث على الائتمان مرتين |
| `loans` | `loans_one_per_collateral` | رهن نفس الأصل لتمويلين |
| `stocks` | `stocks_one_per_company` | إدراج الشركة مرتين |
| `stock_offers` | `stock_offers_open` | اكتتابين مفتوحة لنفس الشركة |
| `airline_routes` | `airline_routes_one_plane` | الطائرة الوحدة على مسارين |
| `construction_projects` | `construction_one_per_land` | مشروعين على نفس الأرض |
| `court_cases` | `court_cases_once` | قضيتين لنفس الموضوع |
| `court_verdicts` | `(case_id, level)` | حكمين بنفس الدرجة |
| `contests` | `contests_once` | نفس الدورة مرتين |
| `contest_results` | `(contest_id, place)` | فائزين بنفس المركز |
| `contest_entries` | `(contest_id, character_id)` | مشاركتين لنفس اللاعب بنفس الفعالية |
| `campaigns` | `campaigns_one_open` | إعلانين على نفس المنشور |
| `store_events` | `(store, event_id)` | معالجة نفس إشعار المتجر مرتين |
| `owned_items` | `owned_items_once` | شراء نفس المقتنى مرتين وهو عندك |

وفوقها: الدفتر ما ينعدل ولا ينحذف منه (مشغّل `append-only`)، ومجموع كل عملية صفر لكل عملة (مشغّل مؤجل لنهاية المعاملة)، ومجموع حصص كل شركة ثابت.

## سُمُوّ 0001: العالم والهوية والجلسات والجوال.

الملف: `db/migrations/0001_identity.sql`

| الجدول | الأعمدة | وصفه |
| --- | --- | --- |
| `characters` | 24 |  |
| `cities` | 8 |  |
| `countries` | 3 |  |
| `currencies` | 4 |  |
| `idempotency_keys` | 7 | نتيجة كل كتابة حساسة محفوظة بمفتاحها. الإعادة بالبيانات نفسها تعيد النتيجة، وبغيرها تُرفض. |
| `phone_settings` | 16 |  |
| `player_blocks` | 4 |  |
| `rate_limits` | 3 |  |
| `sessions` | 10 |  |
| `users` | 10 |  |
| `worlds` | 8 |  |

```mermaid
erDiagram
  cities ||--o{ characters : "city_id"
  users ||--o{ characters : "user_id"
  countries ||--o{ cities : "country_code"
  currencies ||--o{ countries : "currency"
  characters ||--o{ phone_settings : "character_id"
  characters ||--o{ player_blocks : "blocked_id"
  characters ||--o{ player_blocks : "blocker_id"
  users ||--o{ sessions : "user_id"
  currencies ||--o{ worlds : "base_currency"
```

## سُمُوّ 0002: البنوك والحسابات والدفتر مزدوج القيد.

الملف: `db/migrations/0002_ledger.sql`

| الجدول | الأعمدة | وصفه |
| --- | --- | --- |
| `bank_accounts` | 12 |  |
| `banks` | 18 |  |
| `cards` | 16 |  |
| `ledger_accounts` | 9 |  |
| `ledger_holds` | 10 |  |
| `ledger_postings` | 12 |  |
| `ledger_transactions` | 10 |  |

```mermaid
erDiagram
  banks ||--o{ bank_accounts : "bank_id"
  characters ||--o{ bank_accounts : "character_id"
  ledger_accounts ||--o{ bank_accounts : "ledger_account_id"
  ledger_accounts ||--o{ banks : "ledger_account_id"
  bank_accounts ||--o{ cards : "bank_account_id"
  characters ||--o{ cards : "character_id"
  currencies ||--o{ ledger_accounts : "currency"
  ledger_accounts ||--o{ ledger_holds : "account_id"
  characters ||--o{ ledger_postings : "counterparty_id"
  ledger_accounts ||--o{ ledger_postings : "account_id"
  ledger_accounts ||--o{ ledger_postings : "account_id, currency"
  ledger_transactions ||--o{ ledger_postings : "transaction_id"
  ledger_transactions ||--o{ ledger_transactions : "reversal_of"
```

## سُمُوّ 0003: المستفيدون والتحويلات والمهام والتنبيهات والعقد الوظيفي المختصر.

الملف: `db/migrations/0003_gameplay.sql`

| الجدول | الأعمدة | وصفه |
| --- | --- | --- |
| `beneficiaries` | 9 |  |
| `employment_contracts` | 25 | الحد الأدنى من العقد الوظيفي ليظهر الراتب القادم. تتوسع أعمدته في المرحلة الثانية. |
| `notifications` | 11 |  |
| `player_events` | 5 | أحداث المزامنة: إشارات بلا مبالغ، بترتيب تسلسلي لكل لاعب. |
| `task_assignments` | 15 |  |
| `task_definitions` | 10 |  |
| `task_submissions` | 6 |  |
| `transfer_quotes` | 16 |  |
| `transfers` | 17 |  |

```mermaid
erDiagram
  characters ||--o{ beneficiaries : "owner_id"
  characters ||--o{ beneficiaries : "target_id"
  characters ||--o{ employment_contracts : "character_id"
  currencies ||--o{ employment_contracts : "currency"
  characters ||--o{ notifications : "character_id"
  currencies ||--o{ notifications : "currency"
  characters ||--o{ player_events : "character_id"
  characters ||--o{ task_assignments : "character_id"
  currencies ||--o{ task_assignments : "currency"
  ledger_transactions ||--o{ task_assignments : "reward_transaction_id"
  task_definitions ||--o{ task_assignments : "task_id, task_version"
  task_assignments ||--o{ task_submissions : "assignment_id"
  bank_accounts ||--o{ transfer_quotes : "from_account_id"
  bank_accounts ||--o{ transfer_quotes : "to_account_id"
  beneficiaries ||--o{ transfer_quotes : "beneficiary_id"
  characters ||--o{ transfer_quotes : "receiver_id"
  characters ||--o{ transfer_quotes : "sender_id"
  currencies ||--o{ transfer_quotes : "currency"
  payment_requests ||--o{ transfer_quotes : "request_id"
  bank_accounts ||--o{ transfers : "from_account_id"
  bank_accounts ||--o{ transfers : "to_account_id"
  characters ||--o{ transfers : "receiver_id"
  characters ||--o{ transfers : "sender_id"
  currencies ||--o{ transfers : "currency"
  ledger_transactions ||--o{ transfers : "transaction_id"
  transfer_quotes ||--o{ transfers : "quote_id"
```

## سُمُوّ 0004: الإعدادات بإصداراتها، والمهام المجدولة، والإدارة، وسجل التدقيق، والمطابقة.

الملف: `db/migrations/0004_operations.sql`

| الجدول | الأعمدة | وصفه |
| --- | --- | --- |
| `admin_sessions` | 6 |  |
| `admin_users` | 8 |  |
| `audit_log` | 7 |  |
| `economy_settings` | 8 |  |
| `jobs` | 15 |  |
| `reconciliation_runs` | 6 |  |
| `worker_heartbeats` | 2 |  |

```mermaid
erDiagram
  admin_users ||--o{ admin_sessions : "admin_id"
  admin_users ||--o{ audit_log : "admin_id"
```

## المرحلة الثانية: العمل الحر والوظائف والدراسة والراتب والبطاقات والادخار والعضوية.

الملف: `db/migrations/0005_income.sql`

| الجدول | الأعمدة | وصفه |
| --- | --- | --- |
| `card_charges` | 13 |  |
| `card_days` | 4 |  |
| `enrolments` | 9 |  |
| `experience` | 4 |  |
| `freelance_profiles` | 24 |  |
| `freelance_upgrades` | 8 | كل مستوى يُشترى مرة واحدة. |
| `job_applications` | 15 |  |
| `job_openings` | 25 |  |
| `memberships` | 12 |  |
| `payroll_entries` | 23 |  |
| `savings_goals` | 13 |  |
| `term_deposits` | 15 |  |
| `work_tasks` | 10 |  |

```mermaid
erDiagram
  cards ||--o{ card_charges : "card_id"
  cards ||--o{ card_days : "card_id"
  characters ||--o{ enrolments : "character_id"
  characters ||--o{ experience : "character_id"
  characters ||--o{ freelance_profiles : "character_id"
  characters ||--o{ freelance_upgrades : "character_id"
  characters ||--o{ job_applications : "character_id"
  job_openings ||--o{ job_applications : "opening_id"
  cities ||--o{ job_openings : "city_id"
  currencies ||--o{ job_openings : "currency"
  characters ||--o{ memberships : "character_id"
  subscriptions ||--o{ memberships : "subscription_id"
  employment_contracts ||--o{ payroll_entries : "contract_id"
  bank_accounts ||--o{ savings_goals : "bank_account_id"
  characters ||--o{ savings_goals : "character_id"
  characters ||--o{ term_deposits : "character_id"
  employment_contracts ||--o{ work_tasks : "contract_id"
```

## المرحلة الثالثة: الشركات والفروع والمخزون والشحن والتصنيع والعقار وسوق اللاعبين والمزادات.

الملف: `db/migrations/0006_economy.sql`

| الجدول | الأعمدة | وصفه |
| --- | --- | --- |
| `auction_bids` | 9 |  |
| `auctions` | 25 |  |
| `belongings` | 8 |  |
| `branch_products` | 7 |  |
| `branch_sales` | 9 |  |
| `branches` | 27 |  |
| `companies` | 28 |  |
| `company_books` | 7 | قائمة الدخل اليومية لكل وحدة: معرّف الفرع، أو معرّف الشركة لمصاريف الإدارة. |
| `company_claims` | 18 |  |
| `company_partners` | 10 | توقيعات عقد التأسيس. لا تنتقل حصة ولا مال قبل اكتمالها كلها. |
| `company_payrolls` | 10 |  |
| `company_proposals` | 12 |  |
| `company_research` | 5 |  |
| `company_roles` | 7 |  |
| `company_shares` | 8 |  |
| `company_votes` | 7 |  |
| `leases` | 16 |  |
| `listing_offers` | 15 |  |
| `listings` | 20 |  |
| `production_runs` | 16 |  |
| `properties` | 24 |  |
| `property_history` | 7 |  |
| `recipe_licences` | 11 |  |
| `shipments` | 32 | شحنة واحدة لها سجل واحد في كل الواجهات: طلب مورد، أو نقل بين فرعين، أو صفقة جملة، أو توصيل للاعب. |
| `stock_items` | 10 | المخزون بمتوسط تكلفة موزون: الكمية وإجمالي تكلفتها، فلا تضيع هللة في القسمة. |
| `trades` | 12 |  |
| `watchlist` | 5 |  |
| `wholesale_days` | 5 | ما باعه اللاعبون للسوق بالجملة اليوم في كل مدينة، ومنه ينزل السعر مع الإغراق. |

```mermaid
erDiagram
  auctions ||--o{ auction_bids : "auction_id"
  characters ||--o{ auction_bids : "bidder_id"
  currencies ||--o{ auctions : "currency"
  characters ||--o{ belongings : "character_id"
  branches ||--o{ branch_products : "branch_id"
  branches ||--o{ branch_sales : "branch_id"
  cities ||--o{ branches : "city_id"
  companies ||--o{ branches : "company_id"
  properties ||--o{ branches : "property_id"
  characters ||--o{ companies : "founder_id"
  cities ||--o{ companies : "city_id"
  currencies ||--o{ companies : "currency"
  ledger_accounts ||--o{ companies : "ledger_account_id"
  companies ||--o{ company_books : "company_id"
  companies ||--o{ company_claims : "company_id"
  characters ||--o{ company_partners : "character_id"
  companies ||--o{ company_partners : "company_id"
  companies ||--o{ company_payrolls : "company_id"
  companies ||--o{ company_proposals : "company_id"
  companies ||--o{ company_research : "company_id"
  characters ||--o{ company_roles : "character_id"
  companies ||--o{ company_roles : "company_id"
  companies ||--o{ company_shares : "company_id"
  company_proposals ||--o{ company_votes : "proposal_id"
  currencies ||--o{ leases : "currency"
  properties ||--o{ leases : "property_id"
  listings ||--o{ listing_offers : "listing_id"
  cities ||--o{ listings : "city_id"
  currencies ||--o{ listings : "currency"
  branches ||--o{ production_runs : "branch_id"
  cities ||--o{ properties : "city_id"
  currencies ||--o{ properties : "currency"
  loans ||--o{ properties : "pledged_to"
  properties ||--o{ property_history : "property_id"
  companies ||--o{ recipe_licences : "licensee_id"
  companies ||--o{ recipe_licences : "owner_id"
  currencies ||--o{ shipments : "currency"
  branches ||--o{ stock_items : "branch_id"
  listings ||--o{ trades : "listing_id"
  characters ||--o{ watchlist : "character_id"
  cities ||--o{ wholesale_days : "city_id"
```

## المرحلة الرابعة (أ): الصرف والوثائق والخدمات الحكومية والمخالفات والسفر وخدمات المدينة.

الملف: `db/migrations/0007_world.sql`

| الجدول | الأعمدة | وصفه |
| --- | --- | --- |
| `airlines` | 10 |  |
| `fines` | 17 |  |
| `flights` | 11 | رحلة بموعدها. تُنشأ مع أول حجز لاعب، ومقاعدها المتبقية تُحسب من سعتها وحجوزات النظام واللاعبين. |
| `fx_quotes` | 16 |  |
| `official_documents` | 10 |  |
| `perks` | 12 |  |
| `restrictions` | 11 | تقييد مؤقت بقرار مسبب فقط. لا يمنع شكوى ولا اعتراضاً ولا كشف حساب. |
| `service_requests` | 18 |  |
| `trips` | 27 |  |
| `vehicle_history` | 9 | سجل المركبة يبقى معها مهما تغيّر المالك، ولا يُعدَّل ولا يُحذف إلا مع عالم العرض. |
| `vehicles` | 21 |  |

```mermaid
erDiagram
  companies ||--o{ airlines : "company_id"
  characters ||--o{ fines : "character_id"
  airlines ||--o{ flights : "airline_id"
  cities ||--o{ flights : "from_city"
  cities ||--o{ flights : "to_city"
  characters ||--o{ fx_quotes : "character_id"
  currencies ||--o{ fx_quotes : "from_currency"
  currencies ||--o{ fx_quotes : "to_currency"
  characters ||--o{ official_documents : "character_id"
  countries ||--o{ official_documents : "country"
  characters ||--o{ perks : "character_id"
  cities ||--o{ perks : "city_id"
  currencies ||--o{ perks : "currency"
  characters ||--o{ restrictions : "character_id"
  characters ||--o{ service_requests : "character_id"
  characters ||--o{ trips : "character_id"
  cities ||--o{ trips : "from_city"
  cities ||--o{ trips : "to_city"
  currencies ||--o{ trips : "currency"
  currencies ||--o{ trips : "paid_currency"
  flights ||--o{ trips : "flight_id"
  vehicles ||--o{ vehicle_history : "vehicle_id"
  cities ||--o{ vehicles : "city_id"
  loans ||--o{ vehicles : "pledged_to"
```

## المرحلة الرابعة (ب): البنوك الخاصة وبنوك اللاعبين، السجل الائتماني، التمويل، وضمان الودائع.

الملف: `db/migrations/0008_banking.sql`

| الجدول | الأعمدة | وصفه |
| --- | --- | --- |
| `bank_branches` | 6 |  |
| `bank_days` | 15 | نتيجة كل يوم: عملاء السوق بنموذج محاكاة معلن، وعملاء اللاعبين من القيود الفعلية. |
| `bank_liquidations` | 14 |  |
| `bank_managers` | 4 |  |
| `bank_restrictions` | 12 |  |
| `bank_terms` | 12 | كل تغيير سعر إصدار جديد بوقت سريان. العقود الموقعة تحتفظ بشروطها. |
| `credit_events` | 18 |  |
| `deposit_claims` | 12 |  |
| `loan_instalments` | 11 |  |
| `loan_quotes` | 19 |  |
| `loans` | 33 |  |

```mermaid
erDiagram
  banks ||--o{ bank_branches : "bank_id"
  cities ||--o{ bank_branches : "city_id"
  banks ||--o{ bank_days : "bank_id"
  banks ||--o{ bank_liquidations : "bank_id"
  banks ||--o{ bank_managers : "bank_id"
  characters ||--o{ bank_managers : "character_id"
  banks ||--o{ bank_restrictions : "bank_id"
  banks ||--o{ bank_terms : "bank_id"
  currencies ||--o{ credit_events : "currency"
  bank_liquidations ||--o{ deposit_claims : "liquidation_id"
  characters ||--o{ deposit_claims : "character_id"
  loans ||--o{ loan_instalments : "loan_id"
  banks ||--o{ loan_quotes : "bank_id"
  characters ||--o{ loan_quotes : "character_id"
  currencies ||--o{ loan_quotes : "currency"
  banks ||--o{ loans : "bank_id"
  currencies ||--o{ loans : "currency"
```

## المرحلة الرابعة (ج): أسواق الأسهم، الأوامر والصفقات، التوزيعات، الإفصاحات، والطرح العام.

الملف: `db/migrations/0009_exchange.sql`

| الجدول | الأعمدة | وصفه |
| --- | --- | --- |
| `exchange_days` | 5 |  |
| `server_state` | 3 | ملح الأسعار عشوائي لكل قاعدة، فما تُحسب أسعار بكرة من الكود المنشور. |
| `stock_alerts` | 8 |  |
| `stock_candles` | 10 |  |
| `stock_dividend_payments` | 7 | استحقاق واحد لكل مالك في كل توزيع مهما أُعيد التشغيل. |
| `stock_dividends` | 10 |  |
| `stock_exchanges` | 6 |  |
| `stock_flags` | 14 | اشتباه يراجعه شخص. لا يترتب عليه أي عقوبة من نفسه. |
| `stock_news` | 7 |  |
| `stock_offers` | 15 |  |
| `stock_orders` | 22 |  |
| `stock_positions` | 8 | ملاك أسهم الشركات المدرجة من البداية. النظام مالك حقيقي له كمية محدودة، فلا بيع لغير مملوك. |
| `stock_reports` | 11 |  |
| `stock_results` | 8 | الربح المحقق والتوزيعات لكل مالك، وتبقى بعد بيع آخر سهم. |
| `stock_subscriptions` | 13 |  |
| `stock_trades` | 18 |  |
| `stocks` | 33 |  |

```mermaid
erDiagram
  stock_exchanges ||--o{ exchange_days : "exchange_id"
  characters ||--o{ stock_alerts : "character_id"
  stocks ||--o{ stock_alerts : "stock_id"
  stocks ||--o{ stock_candles : "stock_id"
  stock_dividends ||--o{ stock_dividend_payments : "dividend_id"
  ledger_holds ||--o{ stock_dividends : "hold_id"
  stocks ||--o{ stock_dividends : "stock_id"
  currencies ||--o{ stock_exchanges : "currency"
  stocks ||--o{ stock_flags : "stock_id"
  stocks ||--o{ stock_news : "stock_id"
  companies ||--o{ stock_offers : "company_id"
  stocks ||--o{ stock_offers : "stock_id"
  bank_accounts ||--o{ stock_orders : "account_id"
  ledger_holds ||--o{ stock_orders : "hold_id"
  stocks ||--o{ stock_orders : "stock_id"
  stocks ||--o{ stock_positions : "stock_id"
  stocks ||--o{ stock_reports : "stock_id"
  stocks ||--o{ stock_results : "stock_id"
  bank_accounts ||--o{ stock_subscriptions : "account_id"
  ledger_holds ||--o{ stock_subscriptions : "hold_id"
  stock_offers ||--o{ stock_subscriptions : "offer_id"
  stocks ||--o{ stock_trades : "stock_id"
  companies ||--o{ stocks : "company_id"
  stock_exchanges ||--o{ stocks : "exchange_id"
```

## المرحلة الرابعة (د): شركات طيران اللاعبين، ومشاريع البناء.

الملف: `db/migrations/0010_ventures.sql`

| الجدول | الأعمدة | وصفه |
| --- | --- | --- |
| `airline_days` | 12 | ربحية المسار لكل يوم. |
| `airline_planes` | 13 | طيارة على مسار: مملوكة للشركة من سوق المركبات، أو مستأجرة من النظام باليوم. |
| `airline_routes` | 16 |  |
| `construction_projects` | 27 |  |
| `construction_stages` | 21 |  |

```mermaid
erDiagram
  airline_routes ||--o{ airline_days : "route_id"
  airlines ||--o{ airline_planes : "airline_id"
  vehicles ||--o{ airline_planes : "vehicle_id"
  airline_planes ||--o{ airline_routes : "plane_id"
  airlines ||--o{ airline_routes : "airline_id"
  cities ||--o{ airline_routes : "from_city"
  cities ||--o{ airline_routes : "to_city"
  currencies ||--o{ construction_projects : "currency"
  properties ||--o{ construction_projects : "property_id"
  construction_projects ||--o{ construction_stages : "project_id"
```

## الموضوع الواحد ما يُنظر مرتين.

الملف: `db/migrations/0011_justice.sql`

| الجدول | الأعمدة | وصفه |
| --- | --- | --- |
| `court_cases` | 34 |  |
| `court_events` | 5 |  |
| `court_evidence` | 11 |  |
| `court_settlements` | 9 |  |
| `court_verdicts` | 9 | حكم أول درجة ثم حكم استئناف واحد. الأول يبقى محفوظاً ولو تغيرت النتيجة. |
| `reports` | 25 |  |

```mermaid
erDiagram
  currencies ||--o{ court_cases : "currency"
  court_cases ||--o{ court_events : "case_id"
  court_cases ||--o{ court_evidence : "case_id"
  court_cases ||--o{ court_settlements : "case_id"
  court_cases ||--o{ court_verdicts : "case_id"
  characters ||--o{ reports : "reporter_id"
```

## لا يدخل الصدارة ولا ياخذ جائزة: حسابات الاختبار والإدارة.

الملف: `db/migrations/0012_contests.sql`

| الجدول | الأعمدة | وصفه |
| --- | --- | --- |
| `contest_answers` | 7 | جواب واحد لكل جولة. القرارات المسجلة هي مصدر النتيجة الوحيد. |
| `contest_appeals` | 9 |  |
| `contest_corrections` | 11 | فرق موثق بعد قرار تصحيح. النتيجة السابقة تبقى هنا. |
| `contest_entries` | 6 |  |
| `contest_funds` | 3 | صندوق كل دورة. الباقي من المراكز الفاضية يبقى فيه وينقص تمويل الفعالية التالية. |
| `contest_results` | 11 |  |
| `contests` | 19 |  |
| `leader_appeals` | 11 |  |
| `leader_honours` | 4 | الثلاثة الأوائل عالمياً في الثروة: مزايا شكلية تتبع الترتيب. |
| `leader_rows` | 8 |  |
| `leader_runs` | 5 |  |

```mermaid
erDiagram
  contest_entries ||--o{ contest_answers : "contest_id, character_id"
  contests ||--o{ contest_answers : "contest_id"
  characters ||--o{ contest_appeals : "character_id"
  contests ||--o{ contest_appeals : "contest_id"
  contests ||--o{ contest_corrections : "contest_id"
  characters ||--o{ contest_entries : "character_id"
  contests ||--o{ contest_entries : "contest_id"
  ledger_accounts ||--o{ contest_funds : "ledger_account_id"
  contest_entries ||--o{ contest_results : "contest_id, character_id"
  contests ||--o{ contest_results : "contest_id"
  characters ||--o{ contests : "owner_id"
  characters ||--o{ leader_appeals : "character_id"
  characters ||--o{ leader_honours : "character_id"
  characters ||--o{ leader_rows : "character_id"
```

## المجتمع والرسائل والأخبار (القسم 27).

الملف: `db/migrations/0013_social.sql`

| الجدول | الأعمدة | وصفه |
| --- | --- | --- |
| `campaign_views` | 4 |  |
| `campaigns` | 22 | الميزانية تنحجز كاملة في حساب الضمان، وينصرف منها بقدر الوصول الفعلي، والباقي يرجع لصاحبه. |
| `creator_earnings` | 9 |  |
| `creator_runs` | 3 | أرباح صناع المحتوى: من رسوم إعلانات مصروفة فعلاً، بعدد المتفاعلين المختلفين. |
| `follows` | 5 |  |
| `media` | 11 | الصور تنحفظ بعد ما ينشال منها كل وصف مخفي (الموقع والجهاز). |
| `messages` | 13 |  |
| `news` | 10 | خبر النظام مربوط بحدث حصل ووقته. رأي اللاعب والإعلان لهم جداولهم وما ينكتبون هنا. |
| `player_mutes` | 4 | الكتم يخفي منشورات وتنبيهات شخص عن صاحبه بس، والطرف الثاني ما يدري. |
| `poll_votes` | 5 |  |
| `polls` | 4 |  |
| `post_likes` | 4 |  |
| `post_media` | 4 |  |
| `post_tags` | 5 |  |
| `posts` | 22 |  |
| `thread_members` | 9 |  |
| `threads` | 8 |  |
| `verifications` | 10 | التوثيق قرار من مشرف المحتوى، وما له علاقة بأي اشتراك. |

```mermaid
erDiagram
  campaigns ||--o{ campaign_views : "campaign_id"
  currencies ||--o{ campaigns : "currency"
  posts ||--o{ campaigns : "post_id"
  characters ||--o{ creator_earnings : "character_id"
  currencies ||--o{ creator_earnings : "currency"
  characters ||--o{ follows : "follower_id"
  characters ||--o{ media : "owner_id"
  characters ||--o{ messages : "author_id"
  media ||--o{ messages : "media_id"
  threads ||--o{ messages : "thread_id"
  cities ||--o{ news : "city_id"
  characters ||--o{ player_mutes : "muted_id"
  characters ||--o{ player_mutes : "muter_id"
  characters ||--o{ poll_votes : "character_id"
  polls ||--o{ poll_votes : "post_id"
  posts ||--o{ polls : "post_id"
  characters ||--o{ post_likes : "character_id"
  posts ||--o{ post_likes : "post_id"
  media ||--o{ post_media : "media_id"
  posts ||--o{ post_media : "post_id"
  posts ||--o{ post_tags : "post_id"
  characters ||--o{ posts : "author_id"
  cities ||--o{ posts : "city_id"
  posts ||--o{ posts : "parent_id"
  posts ||--o{ posts : "root_id"
  characters ||--o{ thread_members : "character_id"
  threads ||--o{ thread_members : "thread_id"
  characters ||--o{ verifications : "character_id"
```

## الأندية والرياضات الإلكترونية (القسم 27).

الملف: `db/migrations/0014_clubs.sql`

| الجدول | الأعمدة | وصفه |
| --- | --- | --- |
| `club_books` | 5 | دخل ومصروف النادي باليوم والبند. |
| `club_contracts` | 17 |  |
| `club_managers` | 5 | إداري يعينه المالك: يدير التشكيلة والتدريب والمباريات، وما يلمس الفلوس. |
| `club_matches` | 19 |  |
| `club_people` | 20 | لاعبون ومدربون وطاقم. من له شخصية لاعب حقيقي سجّل نفسه. |
| `club_sponsors` | 17 |  |
| `club_teams` | 19 | فريق لكل لعبة. الفريق بدون نادٍ منافس من النظام بقوة معلنة. |
| `club_transfers` | 13 | انتقال بين ناديين: مبلغه محجوز من المشتري لين يرد البائع. |
| `clubs` | 23 |  |
| `tournament_entries` | 9 |  |
| `tournaments` | 14 |  |

```mermaid
erDiagram
  clubs ||--o{ club_books : "club_id"
  club_people ||--o{ club_contracts : "person_id"
  club_teams ||--o{ club_contracts : "team_id"
  clubs ||--o{ club_contracts : "club_id"
  characters ||--o{ club_managers : "character_id"
  clubs ||--o{ club_managers : "club_id"
  club_teams ||--o{ club_matches : "away_id"
  club_teams ||--o{ club_matches : "home_id"
  tournaments ||--o{ club_matches : "tournament_id"
  characters ||--o{ club_people : "character_id"
  clubs ||--o{ club_sponsors : "club_id"
  companies ||--o{ club_sponsors : "company_id"
  cities ||--o{ club_teams : "city_id"
  clubs ||--o{ club_teams : "club_id"
  club_people ||--o{ club_transfers : "person_id"
  clubs ||--o{ club_transfers : "from_club"
  clubs ||--o{ club_transfers : "to_club"
  characters ||--o{ clubs : "owner_id"
  cities ||--o{ clubs : "city_id"
  ledger_accounts ||--o{ clubs : "ledger_account_id"
  club_teams ||--o{ tournament_entries : "team_id"
  tournaments ||--o{ tournament_entries : "tournament_id"
```

## المرحلة الخامسة (هـ): الجواهر والمقتنيات والاشتراك والإنجازات ودعوة الأصدقاء.

الملف: `db/migrations/0015_store.sql`

| الجدول | الأعمدة | وصفه |
| --- | --- | --- |
| `gem_entries` | 9 |  |
| `gem_wallets` | 4 | محفظة مستقلة عن الدفتر المالي: ما لها عملة ولا تدخل في الثروة ولا التأمين. |
| `owned_items` | 7 |  |
| `referrals` | 7 |  |
| `store_events` | 11 | كل إشعار من المتجر مرة وحدة مهما تكرر إرساله. |
| `subscriptions` | 13 | اشتراك المتجر كما يعرفه المتجر. الاستحقاق نفسه في memberships، صف لكل مدة مدفوعة. |

```mermaid
erDiagram
  characters ||--o{ gem_entries : "character_id"
  characters ||--o{ gem_wallets : "character_id"
  characters ||--o{ owned_items : "character_id"
  characters ||--o{ referrals : "invitee_id"
  characters ||--o{ referrals : "inviter_id"
  characters ||--o{ subscriptions : "character_id"
```

## مؤشرات الاقتصاد للإدارة: من وين دخلت الفلوس على اللاعبين ووين راحت، يوم بيوم بتوقيت الرياض.

الملف: `db/migrations/0016_economy_days.sql`

| الجدول | الأعمدة | وصفه |
| --- | --- | --- |
| `economy_days` | 4 | مؤشرات الاقتصاد للإدارة: من وين دخلت الفلوس على اللاعبين ووين راحت، يوم بيوم بتوقيت الرياض. تنحسب مرة وحدة بعد نهاية اليوم من الدفتر نفسه، فما تتغير بعدها ولا تثقّل القراءة. |
| `economy_flows` | 6 | صافي كل نوع حركة على حسابات اللاعبين وشركاتهم وأنديتهم. اللي ينتقل بينهم صافيه صفر من نفسه. |
| `economy_supply` | 4 | مجموع اللي معهم بنهاية اليوم، لكل عملة. |

```mermaid
erDiagram
  currencies ||--o{ economy_flows : "currency"
  economy_days ||--o{ economy_flows : "day_key"
  currencies ||--o{ economy_supply : "currency"
  economy_days ||--o{ economy_supply : "day_key"
```

## القسم 9: التحويل المؤجل والدوري، وطلب الدفع، وتحويلات خزينة الشركة بتفويض منفصل.

الملف: `db/migrations/0017_payments.sql`

| الجدول | الأعمدة | وصفه |
| --- | --- | --- |
| `company_payments` | 16 | تحويلات خزينة الشركة. من نفذها مسجل، وحد كل مسؤول منفصل عن حد حسابه الشخصي. |
| `payment_request_payments` | 5 | كل لاعب يدفع الطلب مرة وحدة، حتى لو الطلب ينفع لأكثر من شخص. |
| `payment_requests` | 15 | طلب الدفع: رمز يفتح مراجعة وما يخصم شي. له وقت ينتهي فيه وعدد مرات معلن. |
| `transfer_schedule_runs` | 6 | كل موعد له هوية وحدة: الجدولة ووقتها. فما يتنفذ الموعد مرتين مهما تكرر العامل. |
| `transfer_schedules` | 18 | كل جدولة موعدها القادم معروف، وتتوقف لو ألغاها صاحبها أو كملت مراتها أو تعثرت ثلاث مرات ورا بعض. |

```mermaid
erDiagram
  characters ||--o{ company_payments : "actor_id"
  companies ||--o{ company_payments : "company_id"
  currencies ||--o{ company_payments : "currency"
  ledger_transactions ||--o{ company_payments : "transaction_id"
  payment_requests ||--o{ company_payments : "request_id"
  characters ||--o{ payment_request_payments : "payer_id"
  ledger_transactions ||--o{ payment_request_payments : "transaction_id"
  payment_requests ||--o{ payment_request_payments : "request_id"
  characters ||--o{ payment_requests : "created_by"
  currencies ||--o{ payment_requests : "currency"
  transfer_schedules ||--o{ transfer_schedule_runs : "schedule_id"
  transfers ||--o{ transfer_schedule_runs : "transfer_id"
  bank_accounts ||--o{ transfer_schedules : "from_account_id"
  beneficiaries ||--o{ transfer_schedules : "beneficiary_id"
  characters ||--o{ transfer_schedules : "owner_id"
  characters ||--o{ transfer_schedules : "receiver_id"
  currencies ||--o{ transfer_schedules : "currency"
```

## القسمان 13 و14: ملف الموظف. الحضور والإجازة والإضافي والمكافأة والخصم المسبب والترقية والتقييم.

الملف: `db/migrations/0018_work_files.sql`

| الجدول | الأعمدة | وصفه |
| --- | --- | --- |
| `pay_adjustments` | 16 | كل زيادة أو خصم سطر مستقل بسببه، ويدخل كشفاً واحداً بس. |
| `work_days` | 8 | يوم العمل بتوقيت الورديات. الغياب يعني إنه مو في مدينة الدوام، وإقفال التطبيق ما ينحسب غياب. |
| `work_leaves` | 13 |  |
| `work_offers` | 20 | عرض من صاحب العمل على موظف قائم: تعديل عقد أو إضافي أو تدريب. ما يسري شي بدون قبول الموظف. |
| `work_reviews` | 12 | تقييم المدير: أثره محدود، وعليه اعتراض يحتكم للسجل المقاس. |

```mermaid
erDiagram
  characters ||--o{ pay_adjustments : "character_id"
  characters ||--o{ pay_adjustments : "created_by"
  employment_contracts ||--o{ pay_adjustments : "contract_id"
  payroll_entries ||--o{ pay_adjustments : "payroll_entry_id"
  characters ||--o{ work_days : "character_id"
  employment_contracts ||--o{ work_days : "contract_id"
  characters ||--o{ work_leaves : "character_id"
  characters ||--o{ work_leaves : "decided_by"
  employment_contracts ||--o{ work_leaves : "contract_id"
  characters ||--o{ work_offers : "character_id"
  characters ||--o{ work_offers : "created_by"
  employment_contracts ||--o{ work_offers : "contract_id"
  characters ||--o{ work_reviews : "character_id"
  characters ||--o{ work_reviews : "created_by"
  employment_contracts ||--o{ work_reviews : "contract_id"
```

## القسمان 5 و6: شاشة القفل والخلفية والويدجت، والملاحظات الخاصة.

الملف: `db/migrations/0019_phone_and_operations.sql`

| الجدول | الأعمدة | وصفه |
| --- | --- | --- |
| `admin_approvals` | 11 | قرار كبير ينتظر مشرف ثاني: تعويض فوق حد المشرف الواحد، أو تغيير واسع في قيمة. |
| `buy_requests` | 20 | المشتري يعلن وش يبي وبكم، وثمنه محجوز من لحظتها. أي لاعب عنده البضاعة يبيع له كلها أو بعضها. |
| `module_pauses` | 8 | إيقاف مؤقت لوحدة معطلة. القراءة والإيصالات والاعتراضات والمواعيد تبقى شغالة. |
| `notes` | 7 |  |

```mermaid
erDiagram
  admin_users ||--o{ admin_approvals : "decided_by"
  admin_users ||--o{ admin_approvals : "requested_by"
  cities ||--o{ buy_requests : "city_id"
  currencies ||--o{ buy_requests : "currency"
  admin_users ||--o{ module_pauses : "ended_by"
  admin_users ||--o{ module_pauses : "started_by"
  characters ||--o{ notes : "character_id"
```

## اسم الفئة وشروطها ومزاياها عند البنك. غياب الصف يعني شروط البنك المركزي المرجعية، والرسم من

الملف: `db/migrations/0020_bank_cards.sql`

| الجدول | الأعمدة | وصفه |
| --- | --- | --- |
| `bank_cards` | 10 | اسم الفئة وشروطها ومزاياها عند البنك. غياب الصف يعني شروط البنك المركزي المرجعية، والرسم من «أسعار البنك» المعلنة. التعديل يسري على البطاقات الجديدة فقط. |

```mermaid
erDiagram
  banks ||--o{ bank_cards : "bank_id"
```
