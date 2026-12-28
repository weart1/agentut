# Задачи не выполняются

Сигналы `PlatformIsSilent` (уровень 1), `TasksWait`, `PlatformBreaksTasks`, `JobsWait` (уровень 2), `AgentsStartSlowly`, `JobsGiveUp` (уровень 3).

Исполнители делают всё, что не делает API: запуски агентов, письма, продления, сверку, копию журнала.

**Что происходит само.** Если исполнитель умер, его задачи через 5 минут берёт другой. Начатый запуск продолжается с последнего записанного шага, отправленное письмо второй раз не уходит. Незаконченный запуск не списывается.

## По сигналам

**`PlatformIsSilent`.** Никто не отвечает 5 минут.
1. Группа машин `agentut-worker` в EC2: сколько машин в работе.
2. Машины есть, а работы нет: на одной из них `sudo systemctl status agentut-worker` и последние строки `/var/log/agentut/worker.log`. «Refusing to start in production» — в секрете не хватает настройки, имя написано рядом.
3. Машины не поднимаются: журнал группы. Частые причины: в зоне нет `*.metal`, подпись архива не сошлась.
4. Был выпуск исполнителей: `node scripts/rollout.mjs back workers`.

**`TasksWait`, `AgentsStartSlowly`.** Очередь длиннее, чем успевают.
1. Доска Tasks of agents: сколько запусков идёт и сколько ждёт.
2. Группа растёт сама, новая машина `*.metal` готова примерно через 10 минут. Быстрее — увеличить желаемое число заранее.
3. Если место занимает один агент, остановите его: консоль, Security, Stop.

**`PlatformBreaksTasks`.** Больше 5% запусков кончаются по нашей вине. Смотрите коды на доске: `signature` и `package` — [incidents.md](../security/incidents.md); ошибки моделей — [model-provider-down.md](model-provider-down.md).

**`JobsWait`, `JobsGiveUp`.** Какие задачи и почему:

```sql
select kind, count(*), max(last_error) from jobs where done_at is null and (failed_at is not null or run_at < now() - interval '5 minutes') group by kind order by 2 desc;
```

Задача сдаётся после нескольких попыток. Когда причина устранена, верните её в очередь. Запрос к рабочей базе выполняют двое, с номером происшествия:

```sql
update jobs set failed_at = null, attempts = 0, run_at = now() where kind = '<вид>' and failed_at > now() - interval '1 day';
```

Повтор безопасен: платежи, письма и действия агентов узнают себя по ключу.

## Сервер поставщика не отвечает

Это не наша авария: запуски покупателей не списываются, через час продажи этого агента останавливаются сами и открываются сами, когда сервер вернулся. Поставщик получает сообщения. Если таких агентов сразу много, проверьте выход в интернет у исполнителей:

```sql
select host, fails, down_since, last_error from agent_servers where down_since is not null order by down_since;
```
