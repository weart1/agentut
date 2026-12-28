# Документы проекта

Если вы здесь впервые, читайте в таком порядке: [архитектура](architecture.md), [запуск на своём компьютере](guide/start.md), [передача проекта](handover.md).

| Документ | Когда нужен |
|---|---|
| [handover.md](handover.md) | Что сделано, что осталось заказчику, где чьи аккаунты |
| [traceability.md](traceability.md) | Где в коде и в тестах находится каждый экран и каждое требование ТЗ |
| [testing.md](testing.md) | Виды тестов, последние результаты, что не проверено |
| [architecture.md](architecture.md) | Из чего состоит система и как проходят покупка и запуск агента |
| [data.md](data.md) | Таблицы, классы данных, сроки хранения, шифрование |
| [adr/](adr/README.md) | Почему решено именно так, и чем это отличается от ТЗ |
| [api/openapi.json](api/openapi.json) | Все методы API |
| [security/threats.md](security/threats.md) | Модель угроз и меры против каждой |
| [security/incidents.md](security/incidents.md) | Что делать при происшествии |
| [compliance.md](compliance.md) | Стандарты и правила ЕС: что закрыто кодом, что нет |
| [legal/README.md](legal/README.md) | Черновики договоров и вопросы юристу |
| [runbooks/launch.md](runbooks/launch.md) | Первый запуск в облаке |
| [runbooks/server.md](runbooks/server.md) | Открыть платформу на одном сервере |
| [runbooks/keys.md](runbooks/keys.md) | Все ключи: где лежат и как меняются |
| [runbooks/restore.md](runbooks/restore.md) | Восстановление из копии и учебная авария |
| [runbooks/sandbox.md](runbooks/sandbox.md) | Машины, на которых работают агенты |
| [runbooks/mobile.md](runbooks/mobile.md) | Выпуск мобильных и настольных приложений |

Инструкции по сигналам, на них ссылаются сами сигналы: [деньги не сходятся](runbooks/money.md), [Stripe недоступен](runbooks/stripe-down.md), [журнал не копируется](runbooks/journal.md), [сайт не отвечает](runbooks/site-down.md), [задачи не выполняются](runbooks/workers-down.md), [медленно](runbooks/slow.md), [провайдер моделей недоступен](runbooks/model-provider-down.md).

Проверка `scripts/check-docs.mjs` следит, чтобы ссылки, имена файлов и названия тестов в этих документах были настоящими.
