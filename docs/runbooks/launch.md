# Первый запуск

Порядок действий от пустых аккаунтов до первых покупателей. Каждый шаг называет, кто его делает. Аккаунты и договоры, которые нужны заранее, перечислены в [handover.md](../handover.md).

> Эта последовательность написана по коду и проверена с поддельным облаком. С настоящим AWS её ещё никто не проходил: заложите на первый раз запас времени и начните с тестовой копии.

## 1. Облако

**Кто:** инженер инфраструктуры.

1. Создайте три аккаунта AWS: платформа, безопасность, страница состояния. Вход в них — только через единый вход компании с аппаратным ключом.
2. Создайте вручную бакет для состояния Terraform: версии включены, доступ закрыт.
3. Купите два домена: для сайта и отдельный для файлов агентов. Заведите зоны в Route 53.
4. Заполните настройки и примените стек `security`, как описано в [infra/terraform/README.md](../../infra/terraform/README.md). Вывод `vaults` впишите в `locked_vaults`.
5. В стеке `platform` сначала создайте хранилище образов: сервисам нужно, откуда взять первую версию.

```bash
terraform apply -var-file=../production.tfvars -target=module.delivery
```

## 2. Первая сборка

**Кто:** инженер инфраструктуры.

1. В настройках репозитория GitHub создайте переменные `ROLE_BUILD_TEST`, `ROLE_BUILD_PRODUCTION` (из вывода `roles`), `KERNEL_SHA256` (сумма архива ядра с kernel.org), `ROLLOUT_TEST`, `ROLLOUT_PRODUCTION`.
2. Создайте окружения `test` и `production`. Для `production` включите обязательное согласие второго человека. В каждом — переменные `ROLLOUT` и `ROLE_ROLLOUT`.
3. Включите защиту ветки `main`: проверка второго разработчика и зелёный `ci`.
4. Запустите процесс Release. Он соберёт образы, архив исполнителя и список состава, подпишет их и положит в хранилище.
5. Номер сборки впишите в `first_version`.

## 3. Секреты

**Кто:** два человека вместе. Один вводит, второй сверяет.

Примените стек `platform` ещё раз без `-target`: он создаст базы и четыре пустых секрета. Затем заполните их в Secrets Manager. Значение каждого — JSON, где ключ равен имени настройки.

| Секрет | Что внутри |
|---|---|
| `agentut/api` | `DATABASE_URL`, `DATABASE_SERVICE_URL`, `DATABASE_VAULT_URL`, `CONTENT_DB_US`, `CONTENT_DB_EU`, `JWT_SECRET`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_CONNECT_WEBHOOK_SECRET`, `MAIL_API_KEY`, `ANTHROPIC_API_KEY` и имена из переменной `connections` |
| `agentut/console` | То же без `ANTHROPIC_API_KEY` |
| `agentut/worker` | То же, что у API |
| `agentut/migrate` | `DATABASE_ADMIN_URL`, `CONTENT_US_ADMIN_URL`, `CONTENT_EU_ADMIN_URL` и пять адресов баз |

- Пароли трёх ролей базы придумайте случайными, от 32 знаков. Роли создаст программа `db.js migrate`, она возьмёт пароли из этих адресов.
- Пароли администраторов баз лежат в секретах из вывода `administrators`. Их знает только задача `migrate`.
- `JWT_SECRET` — случайные 64 знака, одинаковые у всех частей.
- Ключи подписи агентов здесь не нужны: они живут в KMS, их адреса подставляет Terraform.

## 4. Базы и первые администраторы

**Кто:** инженер инфраструктуры и два будущих администратора.

1. Подготовьте базы:

```bash
node scripts/rollout.mjs migrate <версия>
```

2. Выкатите остальное:

```bash
node scripts/rollout.mjs all <версия>
```

3. Два будущих администратора регистрируются на сайте как обычные люди и добавляют аппаратный ключ в профиле.
4. Дайте им роль. Это единственный способ получить первых администраторов: дальше роли выдаёт консоль с согласием второго человека, а команда отказывается работать.

```bash
aws ecs run-task --cluster agentut --launch-type FARGATE --task-definition agentut-migrate --network-configuration "$(terraform output -raw rollout | jq -c '{awsvpcConfiguration:{subnets:.migrate.subnets,securityGroups:[.migrate.group],assignPublicIp:"DISABLED"}}')" --overrides '{"containerOverrides":[{"name":"main","command":["node","dist/scripts/db.js","administrators","first@example.com","second@example.com"]}]}'
```

5. Администраторы входят в консоль и выдают роли остальным сотрудникам.

## 5. Внешние сервисы

| Сервис | Что настроить |
|---|---|
| Stripe | Включить Connect для выплат, Tax и Identity. Создать **два** получателя событий на один адрес `https://api.<домен>/webhooks/stripe`. Первый слушает ваш счёт: `checkout.session.*`, `charge.refunded`, `charge.dispute.*`, `invoice.paid`, `invoice.payment_failed`, `customer.subscription.updated`, `customer.subscription.deleted`, `transfer.reversed`. Его подпись — в `STRIPE_WEBHOOK_SECRET`. Второй слушает **счета поставщиков** (Connected accounts): `account.updated`, `payout.paid`, `payout.failed`. Его подпись — в `STRIPE_CONNECT_WEBHOOK_SECRET`. Без второго проверка поставщиков и выплаты не закончатся |
| App Store | Уведомления сервера: `https://api.<домен>/webhooks/apple`. Товары по одному на платный тариф, имена подсказывает API. В App ID включить App Attest и вписать команду и пакет в `app_checks.apple_app_id`: с этого момента выплаты с iPhone требуют ответа Apple |
| Google Play | Pub/Sub с отправкой на `https://api.<домен>/webhooks/google`. Сервисный аккаунт с правом смотреть покупки: его ключ JSON в base64 — в `GOOGLE_PLAY_KEY`, имя добавить в `connections`. В Play Console связать проект Google Cloud с Play Integrity и вписать его номер в `app_checks.google_cloud_project` |
| Google, Apple, Microsoft, Slack, HubSpot, GitHub | Приложения OAuth. Адрес возврата для входа: `https://<домен>/api/v1/auth/oauth/<google или apple>/callback`. Имена ключей добавить в переменную `connections` |
| Почта | Любой сервис, который принимает письмо запросом JSON. SPF, DKIM и DMARC для домена |
| Модели | Ключ Anthropic. Модель по умолчанию требует согласия на хранение данных 30 дней: проверьте договор |
| GitHub | Проверка секретов, Dependabot, правила веток |

Проверка Stripe до открытия: в тестовом режиме пройти покупку, продление, отказ карты, возврат, спор и выплату. Эти вызовы написаны по документации, но с настоящим Stripe ещё не выполнялись.

## 6. Перед открытием

- [ ] Юрист утвердил документы, и они опубликованы в консоли, раздел Settings. Сейчас там черновики `1.0-draft`.
- [ ] Открыты только нужные страны: консоль, Settings, Countries. Сразу после установки открыты страны первой волны, то есть США.
- [ ] Каталог наполнен агентами настоящих поставщиков. Учебных агентов в рабочей базе нет и быть не должно.
- [ ] Проверен побег из песочницы на настоящей машине с KVM: [sandbox.md](sandbox.md).
- [ ] Прошла учебная авария на копии настоящей базы: [restore.md](restore.md).
- [ ] Прошла двухчасовая нагрузка на тестовой копии, вдвое выше ожидаемой:

```bash
node tests/load/load.mjs --base https://test.<домен>/api --minutes 120 --people 50 --tasks 5 --report report.json
```

- [ ] Внешний тест на проникновение пройден, критических и высоких находок нет.
- [ ] Дежурный получил тестовый сигнал уровня 1.
- [ ] Страница состояния открывается, когда остановлен сайт.

## 7. Открытие

Начните с приглашённых людей, затем откройте поиск. Первые две недели каждый день смотрите сверку (консоль, Payouts) и доску Business.

Если что-то пошло не так, предыдущая версия возвращается одной командой:

```bash
node scripts/rollout.mjs back all
```
