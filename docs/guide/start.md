# Запуск на своём компьютере

## Что нужно

- Node.js 22 или новее, pnpm 10.
- PostgreSQL 16 на порту 5432 с пользователем `postgres` и паролем `postgres`. Если его нет, но установлен Docker, программа сама запустит базу в контейнере `agentut-db`.
- Для агентов из пакетов на Linux нужен `bubblewrap` (`apt install bubblewrap`). На macOS и Windows пакеты запускаются только через Docker, остальное работает и так.

## Первый запуск

```bash
pnpm install
```

```bash
pnpm dev
```

Программа соберёт пакеты, создаст базы, заполнит учебный магазин и откроет сайт на http://localhost:3000. Ctrl+C останавливает всё.

Вариант без Node.js, целиком в контейнерах:

```bash
SEED=1 docker compose -f infra/docker/compose.yml up --build
```

## Люди учебного магазина

Все адреса заканчиваются на `@demo.agentut.example`. Код входа показывается на экране. Если просят код приложения-аутентификатора, его секрет для всех учебных людей — `JBSWY3DPEHPK3PXP`.

| Адрес | Кто это |
|---|---|
| `maya` | Покупательница: 7 агентов, тариф Pro, задачи, согласия, переписка |
| `buyer1` … `buyer23` | Обычные покупатели |
| `company` | Владелец компании Brightwell Supply, тариф Business |
| `fin.brightwell`, `sales.brightwell`, `support.brightwell` | Финансы и руководители отделов |
| `rep1.brightwell`, `rep2.brightwell`, `desk1.brightwell`, `desk2.brightwell`, `ops.brightwell`, `audit.brightwell` | Сотрудники и аудитор компании |
| `north` | Поставщик с тарифом Supplier Pro |
| `quiet` | Поставщик агента Daybreak, второй по величине |
| `harbor` (Ирландия), `clinic` и `study` (Нидерланды), `relay` (Великобритания) | Поставщики из Европы |
| `new-supplier` | Человек, который только начал регистрацию поставщика |

Консоль сотрудников открывается на http://localhost:3003:

| Адрес | Роль |
|---|---|
| `support` | Поддержка |
| `moderator`, `moderator2` | Проверка агентов и жалоб |
| `security` | Безопасность |
| `finance`, `finance2` | Деньги, вторая подпись |
| `editor` | Витрина |
| `admin`, `admin2` | Администраторы, вторая подпись |
| `auditor` | Только чтение журнала |

## Что вместо настоящих сервисов

| Сервис | Учебная замена | Как включить настоящий |
|---|---|---|
| Stripe | Учебный банк. Карта `4242 4242 4242 4242` проходит, `4000 0000 0000 0002` отклоняется, `4000 0000 0000 0341` проходит один раз и не продлевается | `PAYMENT_MODE=stripe` и ключи |
| Почта, календарь, магазин | «Practice data» на экране подключений | Ключи OAuth нужного сервиса |
| Модель | Отвечает по правилам, без ИИ | `ANTHROPIC_API_KEY` |
| Письма | Печатаются в журнал API, в консоли есть ящик исходящих | `MAIL_API_URL` и `MAIL_API_KEY` |
| Антивирус | Проверка по признакам файла | `CLAMAV_HOST` |

Все настройки с пояснениями лежат в [.env.example](../../.env.example).

## Частые действия

Начать с чистой базы. Команда **удаляет** учебные базы и создаёт их заново:

```bash
pnpm db:reset && pnpm db:seed
```

Проверки сервера, около минуты:

```bash
pnpm --filter @agentut/api run test
```

Проверки в браузере, около трёх минут. Перед этим остановите `pnpm dev`:

```bash
pnpm build && node scripts/stand.mjs -- pnpm --filter @agentut/e2e exec playwright test --project=pages --project=paths --trace off
```

Если вход пишет «слишком много попыток», подождите 15 минут или очистите таблицу `auth_throttle` в учебной базе.

## Приложения

- Телефоны: `apps/mobile/README.md`.
- Компьютеры: `apps/desktop/README.md`.
