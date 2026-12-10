'use client';

import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiRequestError, api, type ApiSchemas } from '@/lib/api';
import { BOUT_STATUS_LABELS } from '@/lib/scoreboard';
import { createScoreboardSocket } from '@/lib/socket';

type Bout = ApiSchemas['ScoreboardBoutDto'];
type BoutUpdate = Bout & { eventId: string };
const JOIN_RETRY_DELAY = 1_000;
const MAX_JOIN_RETRY_DELAY = 15_000;

async function loadSnapshot(url: string): Promise<Bout[]> {
  const bouts: Bout[] = [];
  let cursor: string | null = null;
  do {
    const query = cursor ? `?limit=100&cursor=${encodeURIComponent(cursor)}` : '?limit=100';
    const page: ApiSchemas['ScoreboardPageDto'] = await api.get(`${url}/scoreboard${query}`);
    bouts.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return bouts;
}

function mergeUpdates(snapshot: Bout[], updates: Map<string, Bout>): Bout[] {
  return snapshot.map((current) => {
    const update = updates.get(current.id);
    if (!update || update.revision <= current.revision) return current;
    const { revision, status, startedAt, endedAt, redScore, blueScore } = update;
    return { ...current, revision, status, startedAt, endedAt, redScore, blueScore };
  });
}

export function PublicScoreboard({ eventId }: { eventId: string }) {
  const client = useQueryClient();
  const url = `/v1/public/events/${encodeURIComponent(eventId)}`;
  const [connected, setConnected] = useState(false);
  const [updates, setUpdates] = useState<Map<string, Bout>>(() => new Map());
  const snapshot = useQuery({
    queryKey: ['public-scoreboard', eventId],
    queryFn: () => loadSnapshot(url),
    refetchInterval: connected ? 30_000 : 2_000,
    retry: false,
  });
  const title = useQuery({
    queryKey: ['public-scoreboard-title', eventId],
    queryFn: async () => (await api.get<ApiSchemas['EventDetailDto']>(url)).title,
    staleTime: 30_000,
    retry: false,
  });

  useEffect(() => {
    const socket = createScoreboardSocket();
    const queryKey = ['public-scoreboard', eventId];
    let joinTimer: ReturnType<typeof setTimeout> | undefined;
    let retryDelay = JOIN_RETRY_DELAY;
    let connection = 0;

    function update(message: BoutUpdate) {
      if (message.eventId !== eventId) return;
      setUpdates((previous) => {
        const existing = previous.get(message.id);
        return existing && existing.revision >= message.revision ? previous : new Map(previous).set(message.id, message);
      });
      const current = client.getQueryData<Bout[]>(queryKey);
      if (current && !current.some(({ id }) => id === message.id)) void client.invalidateQueries({ queryKey });
    }
    async function join(attemptConnection: number) {
      const response = await socket.timeout(1500).emitWithAck('join', { eventId }).catch(() => undefined);
      if (attemptConnection !== connection || !socket.connected) return;
      if (response?.ok === true) {
        setConnected(true);
        // После подписки снимок закрывает разрыв между предыдущим HTTP-запросом и join.
        await client.cancelQueries({ queryKey });
        if (attemptConnection === connection) void client.invalidateQueries({ queryKey });
        return;
      }
      if (response?.code === 'INVALID_EVENT_ID') return;

      // Турнир может стать публичным после открытия страницы, без обрыва сокета.
      joinTimer = setTimeout(() => void join(attemptConnection), retryDelay);
      retryDelay = Math.min(retryDelay * 2, MAX_JOIN_RETRY_DELAY);
    }

    function stopJoining() {
      connection += 1;
      clearTimeout(joinTimer);
    }

    socket.on('connect', () => {
      retryDelay = JOIN_RETRY_DELAY;
      void join(++connection);
    }).on('disconnect', () => {
      stopJoining();
      setConnected(false);
    });
    socket.on('bout_score', update).on('bout_status', update);
    socket.connect();
    return () => {
      stopJoining();
      socket.removeAllListeners().disconnect();
    };
  }, [eventId, client]);

  const unavailable = snapshot.error instanceof ApiRequestError && snapshot.error.status === 404;
  const bouts = mergeUpdates(snapshot.data ?? [], updates);
  const venues = new Map<number, Bout[]>();
  for (const bout of bouts) {
    const group = venues.get(bout.venueNumber);
    if (group) group.push(bout);
    else venues.set(bout.venueNumber, [bout]);
  }

  return (
    <main className="mx-auto min-h-[100dvh] max-w-5xl space-y-5 px-4 py-8 text-zinc-100 sm:px-6">
      <header className="space-y-1.5">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{!unavailable && title.data ? title.data : 'Табло турнира'}</h1>
        {!unavailable && snapshot.data && <p className="text-sm text-zinc-400" role="status">
          {snapshot.isError ? 'Восстанавливаем связь с табло…' : connected ? 'Обновление в реальном времени' : 'Обновление по HTTP'}
        </p>}
      </header>
      {snapshot.isPending && <p className="text-zinc-400" role="status">Загружаем табло…</p>}
      {unavailable && <p className="text-zinc-400" role="alert">Табло турнира недоступно.</p>}
      {snapshot.isError && !unavailable && !snapshot.data && <p className="text-zinc-400" role="status">Не удалось загрузить табло. Подключаемся снова…</p>}
      {snapshot.isSuccess && !bouts.length && <p className="text-zinc-400">На табло пока нет схваток.</p>}
      {!unavailable && <div className="grid items-start gap-4 md:grid-cols-2">
        {Array.from(venues).sort(([first], [second]) => first - second).map(([number, rows]) => (
          <section key={number} className="space-y-3 rounded-xl border border-zinc-800 bg-surface-elevated p-4">
            <h2 className="font-medium text-zinc-200">Ковёр {number}</h2>
            <ul className="divide-y divide-zinc-800">
              {rows.map((bout) => <li key={bout.id} className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-x-2 gap-y-1 py-3 text-center">
                <span className={bout.status === 'live' ? 'col-span-3 text-xs font-semibold text-emerald-400' : 'col-span-3 text-xs text-zinc-400'}>
                  {BOUT_STATUS_LABELS[bout.status] ?? BOUT_STATUS_LABELS.waiting}
                </span>
                <span className="break-words text-sm text-rose-300">{bout.redLastName ?? 'Красный'}</span>
                <span className="whitespace-nowrap text-xl font-semibold tabular-nums" aria-live="polite">{bout.redScore} : {bout.blueScore}</span>
                <span className="break-words text-sm text-sky-300">{bout.blueLastName ?? 'Синий'}</span>
              </li>)}
            </ul>
          </section>
        ))}
      </div>}
    </main>
  );
}
