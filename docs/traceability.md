# Где что находится

Каждый экран и каждое требование ТЗ, файл с кодом и проверка. Последнюю колонку сверяет `scripts/check-docs.mjs`: он ищет в названном файле тест с этим кодом и останавливает сборку, если его нет.

Как читать пути:

- страницы сайта лежат в `apps/web/src/app`, консоли — в `apps/admin/src/app/(desk)`, телефона — в `apps/mobile/src/app`, окна на компьютере — в `apps/desktop/ui/src/screens`;
- модули сервера лежат в `apps/api/src/modules`;
- тесты сервера лежат в `apps/api/test`, тесты в браузере — в `tests/e2e/specs`.

«Общий осмотр» — это `design.spec.ts`. Он открывает страницу под нужной ролью на пяти ширинах и проверяет доступность, один заголовок, одну яркую кнопку, английский язык, доллары, размер текста и ошибки в консоли браузера.

## Экраны

### Покупатель

| Код | Экран | Где | Проверка кроме общего осмотра |
|---|---|---|---|
| B-01 | Главная | `(site)/page.tsx` | — |
| B-02 | Каталог и поиск | `(site)/explore`, `(site)/search` | CAT-2, CAT-3, CAT-4 |
| B-03 | Сфера | `(site)/categories/[slug]` | CAT-1 |
| B-04 | Карточка агента | `(site)/agents/[slug]` | `buyer.spec.ts` |
| B-05 | Профиль поставщика | `(site)/suppliers/[slug]` | — |
| B-06 | Сравнение | `(site)/compare` | CAT-5 |
| B-07 | Для бизнеса | `(site)/business` | — |
| B-08 | Цены | `(site)/pricing` | — |
| B-09 | Стать поставщиком | `(site)/sell` | — |
| B-10 | Безопасность | `(site)/security` | — |
| B-11 | Помощь | `(site)/help`, `(site)/contact` | — |
| B-12 | Состояние | `(site)/status`, отдельная страница `apps/status` | `apps/status/test/status.test.mjs` |
| B-13 | Документы | `(site)/legal`, `(site)/legal/[slug]` | — |
| B-14 | Регистрация и вход | `(calm)/sign-in`, `(calm)/sign-up`, `(calm)/recovery` | ACC-1, ACC-4 |
| B-15 | Первые шаги | `(calm)/onboarding` | `buyer.spec.ts` |
| B-16 | Оплата | `(calm)/checkout`, `(calm)/pay/[session]` | BUY-2, BUY-4, PAY-1 |
| B-17 | Доступы агента | `work/[id]`, правая панель и первый вход | INS-1 |
| B-18 | Подключение сервиса | `work/[id]`, `(my)/connections`, `(calm)/connect`, `supplier/(cabinet)/claude` | SEC-2, `mcp.test.ts`, `programs.test.ts`, `programs.spec.ts` |
| B-19 | Настройка агента | `work/[id]`, вкладка Settings | INS-2 |
| B-19a | Агент готов | `work/[id]`, кнопка Start working | `buyer.spec.ts` |
| B-20 | Мои агенты | `(my)/app/agents` | — |
| B-21 | Рабочее место: агенты, чаты, разработчик | `work/[id]` | RUN-1, RUN-3, `work.test.ts` |
| B-22 | Подтверждение | `(my)/approvals/[id]` | `approvals.spec.ts` |
| B-23 | Журнал действий | `(my)/activity`, `(my)/runs/[id]` | RUN-3 |
| B-24 | Расписания | `(my)/schedules` | RUN-1 |
| B-25 | Настройки агента | `(my)/agents/my/[id]/settings` | INS-3, INS-4 |
| B-26 | Доступы | `(my)/access` | INS-5 |
| B-27 | Подключения | `(my)/connections` | — |
| B-28 | Баланс | `(my)/balance` | RUN-7 |
| B-29 | Подписки | `(my)/subscriptions` | BUY-1, BUY-5 |
| B-30 | Уведомления | `(my)/app/notifications` | — |
| B-31 | Профиль и вход | `(my)/app/profile` | ACC-3, ACC-5 |
| B-32 | Мои данные | `(my)/app/data` | `account.test.ts` |
| B-33 | Поддержка и споры | `(my)/support` | CHAT-8 |
| B-34 | Список чатов | `(my)/messages` | CHAT-3 |
| B-35 | Переписка | `(my)/messages/[id]` | `chat.spec.ts` |

### Компания

Все страницы — в `company/(cabinet)`. Создание компании — `company/new`.

| Код | Экран | Где | Проверка кроме общего осмотра |
|---|---|---|---|
| C-01 | Обзор | `company/(cabinet)/page.tsx` | — |
| C-02 | Люди и отделы | `company/(cabinet)/people` | ORG-1 |
| C-03 | Агенты компании | `company/(cabinet)/agents` | ORG-1, ORG-4 |
| C-04 | Согласования | `company/(cabinet)/approvals` | `company.spec.ts` |
| C-05 | Каталог компании | `company/(cabinet)/catalog` | ORG-7 |
| C-06 | Процессы | `company/(cabinet)/processes` | `orgs.test.ts` |
| C-07 | Подключения | `company/(cabinet)/connections` | — |
| C-08 | Знания | `company/(cabinet)/knowledge` | «an agent finds an answer in the files of the person» |
| C-09 | Расходы | `company/(cabinet)/spend` | ORG-3 |
| C-10 | Счета и документы | `company/(cabinet)/billing` | BUY-7 |
| C-11 | Журнал | `company/(cabinet)/audit` | ORG-5 |
| C-12 | Безопасность | `company/(cabinet)/security` | ACC-7, ACC-8 |
| C-13 | Правила данных | `company/(cabinet)/policies` | ORG-2, ORG-6 |
| C-14 | Договоры и работа на заказ | `company/(cabinet)/projects` | CHAT-10 |
| C-15 | Отчёты | `company/(cabinet)/reports` | — |
| C-16 | Настройки | `company/(cabinet)/settings` | — |

### Поставщик

Все страницы — в `supplier/(cabinet)`. Начало работы — `supplier/new`.

| Код | Экран | Где | Проверка кроме общего осмотра |
|---|---|---|---|
| S-01 | Обзор | `supplier/(cabinet)/page.tsx` | — |
| S-02 | Кто вы: человек или компания | `supplier/new` | `supplier.spec.ts` |
| S-03 | Проверка личности | `supplier/(cabinet)/onboarding`, `(calm)/pay/identity/[id]` | `review.test.ts` |
| S-04 | Публичный профиль | `supplier/(cabinet)/profile` | — |
| S-05 | Мои агенты | `supplier/(cabinet)/agents` | — |
| S-06 | Мастер агента | `supplier/(cabinet)/agents/new`, `supplier/(cabinet)/agents/[id]/edit` | `supplier.spec.ts` |
| S-07 | Лаборатория | `supplier/(cabinet)/agents/[id]/lab` | SUP-2 |
| S-08 | Страница агента | `supplier/(cabinet)/agents/[id]` | SUP-4 |
| S-09 | Продажи | `supplier/(cabinet)/sales`, `supplier/(cabinet)/orders`, `supplier/(cabinet)/refunds` | PAY-5 |
| S-10 | Аналитика | `supplier/(cabinet)/analytics` | SUP-5 |
| S-11 | Кошелёк | `supplier/(cabinet)/wallet` | SUP-6, PAY-12 |
| S-12 | Выплаты и налоги | `supplier/(cabinet)/wallet` | PAY-11 |
| S-13 | Отзывы | `supplier/(cabinet)/reviews` | SUP-7 |
| S-14 | Обращения | `supplier/(cabinet)/cases` | «a big one waits for the supplier, who returns a part or declines» |
| S-15 | Спрос | `supplier/(cabinet)/demand` | CAT-7 |
| S-16 | Работа на заказ | `supplier/(cabinet)/projects` | «custom work is paid by steps» |
| S-17 | Награды | `supplier/(cabinet)/awards` | SUP-8 |
| S-18 | Продвижение | `supplier/(cabinet)/promotion` | CAT-8 |
| S-19 | Команда и ключи | `supplier/(cabinet)/team` | «a key does only what it is allowed, for its own supplier, until it is revoked» |
| S-20 | Настройки и документы | `supplier/(cabinet)/settings` | — |
| S-21 | Список чатов | `supplier/(cabinet)/messages` | CHAT-4 |
| S-22 | Переписка | `supplier/(cabinet)/messages/[id]` | `chat.spec.ts` |

### Консоль сотрудников

| Код | Экран | Где | Проверка кроме общего осмотра |
|---|---|---|---|
| A-01 | Обзор | `page.tsx` | «every page of the console opens» |
| A-02 | Проверка агентов | `reviews` | `supplier.spec.ts` |
| A-03 | Центр безопасности | `security`, `security/incidents/[id]` | SEC-7 |
| A-04 | Люди | `users` | SEC-11 |
| A-05 | Компании | `companies` | `console.spec.ts` |
| A-06 | Поставщики | `suppliers` | — |
| A-07 | Агенты | `agents` | «an agent stopped by the team is not sold and comes back after the lift» |
| A-08 | Заказы и возвраты | `orders` | «a refund above $200 needs two different people» |
| A-09 | Выплаты и сверка | `payouts` | PAY-10 |
| A-10 | Мошенничество | `fraud` | PAY-11 |
| A-11 | Обращения | `cases` | CHAT-9 |
| A-12 | Жалобы | `content`, `appeals` | `console.spec.ts` |
| A-13 | Витрина | `storefront` | — |
| A-14 | Модели | `models` | RUN-9 |
| A-15 | Настройки и документы | `settings` | «the commission changes only after 30 days and with a second person» |
| A-16 | Журнал | `audit` | «the log of the team cannot be changed and shows a break» |
| A-17 | Переписки по обращению | `messages` | CHAT-9 |

Кроме них в консоли есть сотрудники (`people`), заявки на вторую подпись (`requests`) и заявки на данные (`access`).

### Телефон

| Код | Экран | Где | Проверка |
|---|---|---|---|
| P-01 | Первый запуск | `welcome.tsx` | `app.spec.ts` |
| P-02 | Вход и первая задача | `sign-in.tsx`, `setup/[id].tsx` | `app.spec.ts` |
| P-03 | Объяснение доступа | `apps/mobile/src/ui/access.tsx` | `app.spec.ts` |
| P-04 | Подтверждение из уведомления | `approval/[id].tsx` | `app.spec.ts` |
| P-05 | Отправить агенту | `share.tsx` | `app.spec.ts` |
| P-06 | Помощник по уборке | `care/index.tsx`, `care/[group].tsx` | `app.spec.ts` |
| P-07 | Доступы телефона | `phone-access.tsx` | APP-3, APP-8 |
| P-08 | Без сети | `offline.tsx`, `apps/mobile/src/lib/queue.ts` | `app.spec.ts` |

Остальные разделы кабинета на телефоне — в той же папке: подписки, заказы, подключения, компания, поставщик.

### Компьютер

| Код | Экран | Где | Проверка |
|---|---|---|---|
| D-01 | Установка и вход | `welcome.tsx` | `desktop.spec.ts` |
| D-02 | Главное окно | `today.tsx`, `panel.tsx` | APP-8, APP-9 |
| D-03 | Быстрый вызов | `quick.tsx` | `desktop.spec.ts` |
| D-04 | Значок в системе | `apps/desktop/src-tauri/src/shell.rs`, пауза — `local.tsx` | `desktop.spec.ts` |
| D-05 | Доступ к папке | `folders.tsx` | `desktop.spec.ts` |
| D-06 | План изменений | `plan.tsx` | `desktop.spec.ts` |
| D-07 | Агенты на компьютере | `local.tsx` | `desktop.spec.ts` |
| D-08 | Отмена и история | `undo.tsx`, `activity.tsx` | `desktop.spec.ts` |
| D-09 | Обновление | `update.tsx` | `desktop.spec.ts` |
| D-10 | Настройки | `settings.tsx` | `desktop.spec.ts` |

## Требования

### Аккаунт

| Код | Требование | Код на сервере | Проверка |
|---|---|---|---|
| ACC-1 | Passkey, почта, Google, GitHub, Apple | `auth.ts` | `ways-in.test.ts` |
| ACC-2 | Один аккаунт для всех ролей | `account.ts` | `requirements.test.ts` |
| ACC-3 | Устройства и удалённый выход | `account.ts` | `ways-in.test.ts` |
| ACC-4 | Восстановление с задержкой | `auth.ts` | `ways-in.test.ts` |
| ACC-5 | Повторный вход перед важным | `auth.ts`, `payouts.ts` | `requirements.test.ts` |
| ACC-6 | Выгрузка и удаление | `account.ts` | `account.test.ts` |
| ACC-7 | Вход через SSO | `org-access.ts` | `access.test.ts`: OIDC целиком. Для SAML круга с настоящим провайдером не было |
| ACC-8 | SCIM | `org-access.ts` | `access.test.ts` |

### Каталог и покупка

| Код | Требование | Код на сервере | Проверка |
|---|---|---|---|
| CAT-1 | 24 сферы и 10 личных категорий | `catalog.ts`, `packages/shared/src/categories.ts` | `requirements.test.ts` |
| CAT-2 | Поиск по словам и по задаче | `catalog.ts` | `requirements.test.ts` |
| CAT-3 | Фильтры | `catalog.ts` | `requirements.test.ts` |
| CAT-4 | Порядок выдачи | `catalog.ts` | `requirements.test.ts` |
| CAT-5 | Сравнение до четырёх | `catalog.ts` | `requirements.test.ts` |
| CAT-6 | Наборы агентов | `orders.ts` | `money.test.ts` |
| CAT-7 | Запрос отсутствующего агента | `catalog.ts` | `requirements.test.ts` |
| CAT-8 | Реклама с пометкой и лимитом | `catalog.ts`, `supplier.ts` | `requirements.test.ts` |
| BUY-1 | Месяц, год, набор запусков | `billing.ts` | `payments.test.ts` |
| BUY-2 | Полная цена до оплаты | `orders.ts`, `tax.ts` | `requirements.test.ts` |
| BUY-3 | Агент открыт на всех устройствах | `orders.ts`, `providers.ts` | `money.test.ts`, `stores.test.ts` |
| BUY-4 | Второе нажатие не платит дважды | `orders.ts` | `payments.test.ts` |
| BUY-5 | Отмена, доступ до конца периода | `billing.ts` | `payments.test.ts` |
| BUY-6 | Рост цены через 30 дней | `billing.ts`, `supplier.ts` | `payments.test.ts` |
| BUY-7 | Счёт и места | `orders.ts` | `requirements.test.ts` |
| BUY-8 | Оплата за результат | `runs.ts` | `access.test.ts` |

### Установка и запуск

| Код | Требование | Код на сервере | Проверка |
|---|---|---|---|
| INS-1 | Включение одной кнопкой | `installs.ts` | `requirements.test.ts` |
| INS-2 | Форма из манифеста | `installs.ts` | `requirements.test.ts` |
| INS-3 | Четыре уровня настройки | `installs.ts`, `supplier.ts` | `requirements.test.ts`, `supplier.spec.ts` |
| INS-4 | Сброс и история | `installs.ts` | `requirements.test.ts` |
| INS-5 | Новые права — новое согласие | `installs.ts` | `requirements.test.ts` |
| INS-6 | Закрепление версии до 90 дней | `installs.ts` | `requirements.test.ts` |
| INS-7 | Удаление отзывает доступы | `installs.ts` | `requirements.test.ts` |
| RUN-1 | Чат, кнопка, расписание, событие | `runs.ts`, `hooks.ts` | `access.test.ts`, `events.test.ts`, `buyer.spec.ts` |
| RUN-2 | Своя песочница на запуск | `sandbox.ts`, `infra/sandbox` | `runs.test.ts` |
| RUN-3 | Шаги и «Стоп» | `runs.ts` | `runs.test.ts` |
| RUN-4 | Подтверждение с точными данными | `gateway.ts` | `runs.test.ts` |
| RUN-5 | Изменились данные — новый вопрос | `gateway.ts` | `runs.test.ts` |
| RUN-6 | Повтор не делает действие дважды | `runs.ts`, `gateway.ts` | `runs.test.ts` |
| RUN-7 | Лимиты | `runs.ts`, `sandbox.ts` | `runs.test.ts` |
| RUN-8 | Сбой не списывает запуск | `runs.ts` | `runs.test.ts`, `access.test.ts` |
| RUN-9 | Запасная модель | `models.ts` | `requirements.test.ts` |
| RUN-10 | Цепочки агентов | `workflows.ts` | C-06 в `orgs.test.ts` |

### Поставщик и компания

| Код | Требование | Код на сервере | Проверка |
|---|---|---|---|
| SUP-1 | Конструктор, импорт с сервера и из файла, пакет, терминал | `supplier.ts`, `import.ts`, `servers.ts`, `packages/cli` | `review.test.ts`, `import.test.ts` |
| SUP-2 | Лаборатория | `review.ts` | `review.test.ts` |
| SUP-3 | Автоматическая и ручная проверка | `review.ts`, `scan.ts` | `review.test.ts` |
| SUP-4 | Выпуск частями и откат | `review.ts` | `review.test.ts` |
| SUP-5 | Аналитика | `supplier.ts` | `requirements.test.ts` |
| SUP-6 | Кошелёк, удержание, выплаты | `ledger.ts`, `payouts.ts` | `payments.test.ts` |
| SUP-7 | Отзывы, обращения, споры | `cases.ts`, `catalog.ts` | `access.test.ts` |
| SUP-8 | Награды каждый день | `supplier.ts` | `requirements.test.ts` |
| SUP-9 | Апелляция | `appeals.ts` | `appeals.test.ts` |
| SUP-10 | Удалённый агент, MCP и A2A | `runs.ts`, `packages/sdk/src/remote.ts` | `requirements.test.ts` |
| ORG-1 | Отделы, роли, места | `orgs.ts` | `orgs.test.ts` |
| ORG-2 | Правила согласования | `orgs.ts`, `packages/shared/src/policy.ts` | `orgs.test.ts` |
| ORG-3 | Лимиты | `orgs.ts`, `runs.ts` | `requirements.test.ts` |
| ORG-4 | Разрешённые агенты | `orgs.ts` | `requirements.test.ts` |
| ORG-5 | Журнал и выгрузка | `orgs.ts` | `orgs.test.ts` |
| ORG-6 | Срок хранения и регион | `orgs.ts`, `apps/api/src/core/content.ts` | `requirements.test.ts` |
| ORG-7 | Закрытые агенты | `orgs.ts`, `catalog.ts` | `orgs.test.ts` |
| ORG-8 | Свои машины и ключи | `apps/api/src/core/vault.ts`, `sandbox.ts` | `orgs.test.ts` |

### Приложения

| Код | Требование | Код | Проверка |
|---|---|---|---|
| APP-1 | Покупка видна везде за 10 секунд | `apps/api/src/core/bus.ts` | `buyer.spec.ts`, `app.spec.ts` |
| APP-2 | Лицо, палец или код для опасного | `apps/mobile/src/lib/device.ts`, `apps/desktop/core/src/host.rs` | `runs.test.ts`, `sign-in.test.ts`, `logic.test.ts`, `app.spec.ts`, `desktop.spec.ts` |
| APP-3 | Отказ в доступе ничего не ломает | `apps/mobile/src/lib/phone-access.ts` | `logic.test.ts`, `app.spec.ts` |
| APP-4 | После выхода ничего не остаётся | `apps/mobile/src/lib/store.ts`, `apps/desktop/core/src/store.rs` | `logic.test.ts`, `app.spec.ts`, `desktop.spec.ts` |
| APP-5 | Нет файлов вне папки | `apps/desktop/core/src/folder.rs` | `desktop.spec.ts`, `apps/desktop/core/tests/files.rs` |
| APP-6 | Чужое обновление не ставится | `apps/desktop/core/src/update.rs` | `desktop.spec.ts`, `apps/desktop/core/tests/update.rs` |
| APP-7 | План отменяется целиком | `apps/desktop/core/src/undo.rs` | `desktop.spec.ts`, `apps/desktop/core/tests/files.rs` |
| APP-8 | Экранный диктор и крупный шрифт | `apps/mobile/src/ui`, `apps/desktop/ui/src` | `app.spec.ts`, `desktop.spec.ts` |
| APP-9 | Обрыв сети ничего не удваивает | `apps/mobile/src/lib/queue.ts` | `logic.test.ts`, `app.spec.ts`, `desktop.spec.ts` |
| APP-10 | Нет криптовалюты в телефоне | `apps/mobile/scripts/check-stores.mjs` | `crypto.test.ts`, `app.spec.ts` |

### Безопасность

| Код | Требование | Код | Проверка |
|---|---|---|---|
| SEC-1 | Клиенты разделены | `apps/api/migrations/009_rls.sql` | `isolation.test.ts`: каждый метод API |
| SEC-2 | Агент не видит токен | `gateway.ts`, `connectors.ts` | `runs.test.ts` |
| SEC-3 | Нет выхода в чужую сеть | `apps/api/src/core/safe-fetch.ts`, `infra/sandbox` | `runs.test.ts`, `infra/sandbox/test.mjs` |
| SEC-4 | Изменённая версия не запускается | `apps/api/src/core/signer.ts` | `runs.test.ts`, `staff.test.ts` |
| SEC-5 | Нет опасного действия без согласия | `gateway.ts` | `runs.test.ts`, `refusals.test.ts` |
| SEC-6 | Другие данные — новое согласие | `gateway.ts` | `runs.test.ts` |
| SEC-7 | Отключение за 60 секунд | `admin-safety.ts`, `runs.ts` | `runs.test.ts`, `refusals.test.ts` |
| SEC-8 | 100 копий сообщения | `providers.ts`, `ledger.ts` | `payments.test.ts` |
| SEC-9 | Украденный токен бесполезен | `apps/api/src/core/session.ts` | `sign-in.test.ts` |
| SEC-10 | В журналах нет секретов | `apps/api/src/core/telemetry.ts` | `services.test.ts`, `staff.test.ts` |
| SEC-11 | Сотрудник видит данные по заявке | `admin-people.ts` | `staff.test.ts` |
| SEC-12 | Удаление удаляет | `account.ts`, `apps/api/src/core/content.ts` | `account.test.ts` |
| SEC-13 | Восстановление за час | `scripts/restore-drill.mjs` | Учебная авария, [testing.md](testing.md) |
| SEC-14 | Нет открытых уязвимостей | — | **Не сделано:** нужна внешняя команда |

### Деньги

| Код | Требование | Код | Проверка |
|---|---|---|---|
| PAY-1 | Одна покупка — один платёж | `orders.ts` | `payments.test.ts` |
| PAY-2 | Доступ после подтверждения | `providers.ts` | `payments.test.ts`, `stripe.test.ts` |
| PAY-3 | Цена из приложения не принимается | `orders.ts` | `payments.test.ts` |
| PAY-4 | Повторы и перепутанные события | `providers.ts` | `payments.test.ts`, `stripe.test.ts` |
| PAY-5 | Возврат до и после выплаты | `ledger.ts` | `payments.test.ts` |
| PAY-6 | Спор останавливает сумму | `ledger.ts` | `payments.test.ts` |
| PAY-7 | Неудачное продление | `billing.ts` | `payments.test.ts`, `plans.test.ts`: на своих часах, не на часах Stripe |
| PAY-8 | Стейблкоины | `providers.ts` | `crypto.test.ts`: с поддельным партнёром |
| PAY-9 | Карта работает без криптовалюты | `orders.ts` | `payments.test.ts` |
| PAY-10 | Проводки сходятся до цента | `ledger.ts`, `payouts.ts` | `payments.test.ts`: с отчётом учебного банка; `stripe.test.ts`: с отчётом учебного Stripe |
| PAY-11 | Пауза 72 часа после смены реквизитов | `payouts.ts` | `money.test.ts`, `payments.test.ts`, `appeals.test.ts` |
| PAY-12 | Полный расчёт продажи | `ledger.ts` | `payments.test.ts` |

### Европа

| Код | Требование | Код | Проверка |
|---|---|---|---|
| EU-1 | Верный НДС в долларах | `tax.ts`, `packages/shared/src/money.ts` | `payments.test.ts`, `rules.test.ts` |
| EU-2 | Номер НДС компании | `tax.ts` | `payments.test.ts`, `rules.test.ts`, `stores.test.ts` |
| EU-3 | Отказ за 14 дней в два шага | `cases.ts` | `payments.test.ts` |
| EU-4 | Данные европейца в ЕС | `apps/api/src/core/content.ts` | `account.test.ts` |
| EU-5 | Ничего лишнего до согласия | `account.ts`, `apps/web/src/proxy.ts` | `account.test.ts` |
| EU-6 | Высокий риск закрыт в ЕС | `catalog.ts` | `account.test.ts` |
| EU-7 | Нет продаж без данных продавца | `review.ts` | `review.test.ts` |
| EU-8 | Выключение страны | `orders.ts` | `payments.test.ts` |
| EU-9 | Нет криптовалюты, где она закрыта | `orders.ts` | `payments.test.ts` |

### Чат

| Код | Требование | Код | Проверка |
|---|---|---|---|
| CHAT-1 | Сообщение приходит сразу | `chat.ts`, `apps/api/src/core/bus.ts` | `chat.test.ts` |
| CHAT-2 | Нет потерь и копий после обрыва | `chat.ts` | `chat.test.ts` |
| CHAT-3 | Чужой чат закрыт | `chat.ts` | `chat.test.ts` |
| CHAT-4 | Поставщик не пишет первым | `chat.ts` | `chat.test.ts` |
| CHAT-5 | Вирус и программа не доходят | `scan.ts` | `chat.test.ts` |
| CHAT-6 | Секрет останавливает отправку | `packages/shared/src/safety.ts` | `chat.test.ts` |
| CHAT-7 | Оплата напрямую — предупреждение | `packages/shared/src/safety.ts` | `chat.test.ts` |
| CHAT-8 | Спор из чата | `cases.ts` | `chat.test.ts` |
| CHAT-9 | Просмотр сотрудником записан | `admin-people.ts`, `chat.ts` | `chat.test.ts` |
| CHAT-10 | Предложение принимается один раз | `chat.ts`, `orders.ts` | `chat.test.ts` |
| CHAT-11 | Клавиатура и диктор | `apps/web/src/app/(my)/messages` | `chat.spec.ts` |

### Дизайн

| Код | Требование | Где следят |
|---|---|---|
| DES-01 | Белый фон, цвета из набора | `scripts/check-design.mjs`, `packages/ui/src/theme.css` |
| DES-02 | Только английский | `scripts/check-design.mjs`, общий осмотр |
| DES-03 | Доллары в одном формате | общий осмотр, `packages/shared/src/format.ts` |
| DES-04 | Контраст | общий осмотр (axe). Ручной проверки людьми не было |
| DES-05 | Нет прокрутки вбок на пяти ширинах | общий осмотр |
| DES-06 | Одна яркая кнопка | общий осмотр |
| DES-07 | Доступы видны до покупки | общий осмотр, `buyer.spec.ts` |
| DES-08 | Approve и Decline равны | `approvals.spec.ts` |
| DES-09 | Нет материалов Playerok | `scripts/check-design.mjs`, общий осмотр |
| DES-10 | Загрузка, пустой список, ошибка | `packages/ui/src/data.tsx`: общий компонент загрузки, списков и ошибок |
| DES-11 | Главная за 2,5 секунды | [testing.md](testing.md) |
