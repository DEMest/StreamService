# StreamService для Codex и Claude Code

Codex использует локальный `AGENTS.md`, если он есть. Claude Code начинает с
[`CLAUDE.md`](../CLAUDE.md). При расхождениях сверяйся по порядку:
Prisma-схема и миграции → код и тесты → CI и Compose → документация.

## Где искать

| Зона | Точка входа |
|---|---|
| Модель данных | [Prisma-схема](../prisma/schema.prisma) и [миграции](../prisma/migrations). Эфир: `Organization → Stream → Broadcast → Recording`. Турнир: `Event → Venue / Bout`, участники — `Athlete`. |
| Эфир и архив | [`stream/`](../apps/api/src/stream), [`recording/`](../apps/api/src/recording), [`infra/mediamtx/`](../infra/mediamtx). MediaMTX принимает SRT/RTMP, FFmpeg пишет live HLS, API выдаёт его зрителю. Готовый архив хранится в S3. |
| Доступ и контракт | [`stream-access.ts`](../apps/api/src/stream/stream-access.ts), [`auth/`](../apps/api/src/auth), [контракт OpenAPI](api-contract.md). Запросы `/v1/org/*` ограничены организацией, чужой объект возвращает 404. |
| Веб | [Страницы](../apps/web/src/app), [плеер](../apps/web/src/components/MatPlayer.tsx), [API-клиент](../apps/web/src/lib/api.ts). У Stream один входной поток, четверть композита вырезает клиент. |
| Требования и выкатка | [SRS](srs.md), [CI](../.github/workflows/ci.yml), [скрипт деплоя](../infra/deploy/deploy.sh). |

## Проверки

- Node.js ≥20 и pnpm из `package.json`. Установка: `pnpm install --frozen-lockfile`.
- API: начни с ближайшего `*.spec.ts` (`pnpm --filter api test --runInBand --testPathPatterns=stream-access`), затем `pnpm check:api`.
- Web: `pnpm check:web`. При изменении UI проверь сценарий в браузере.
- Изменился контракт: `pnpm api:contract`. Изменилась Prisma-схема: добавь новую миграцию.
- Только документация: проверь ссылки и выполни `git diff --check`.

## Перед PR

- Используй отдельную ветку, PR направляй в `main`. Для слияния действуют правила защиты GitHub.
- Сохраняй проверки приватных HLS-ссылок и блокировку удаления активных либо
  приостановленных эфиров.
- Правки `infra/mediamtx/*` или `docker-compose.yml` могут потребовать
  перезапуска приёма. Проверяй их на стенде. Деплой и рестарт на проде
  выполняются по штатному процессу.
