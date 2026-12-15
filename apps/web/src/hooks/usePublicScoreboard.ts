'use client';

import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, retryRateLimitedRead, type ApiSchemas } from '@/lib/api';
import { createScoreboardSocket } from '@/lib/socket';

type Bout = ApiSchemas['PublicScoreboardBoutDto'];
type BoutUpdate = Bout & { eventId: string };
const JOIN_RETRY_DELAY = 1_000;
const MAX_JOIN_RETRY_DELAY = 15_000;

async function loadSnapshot(eventId: string): Promise<Bout[]> {
  const url = `/v1/public/events/${encodeURIComponent(eventId)}/scoreboard?limit=100`;
  const bouts: Bout[] = [];
  let cursor: string | null = null;
  do {
    const page: ApiSchemas['ScoreboardPageDto'] = await api.get(
      cursor ? `${url}&cursor=${encodeURIComponent(cursor)}` : url,
    );
    bouts.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return bouts;
}

export function usePublicScoreboard(eventId: string, enabled = true) {
  const client = useQueryClient();
  const [connectedEvent, setConnectedEvent] = useState<string>();
  const [updates, setUpdates] = useState<Map<string, BoutUpdate>>(() => new Map());
  const connected = enabled && connectedEvent === eventId;
  const snapshot = useQuery({
    queryKey: ['public-scoreboard', eventId],
    enabled,
    queryFn: async ({ queryKey }) => {
      const next = await loadSnapshot(eventId);
      // Запоздалый снимок после переподключения не должен отменять подтверждённый итог.
      const previous = new Map(client.getQueryData<Bout[]>(queryKey)?.map(bout => [bout.id, bout]));
      return next.map(bout => {
        const known = previous.get(bout.id);
        return known && known.revision > bout.revision ? known : bout;
      });
    },
    refetchInterval: connected ? 30_000 : 2_000,
    retry: retryRateLimitedRead,
  });

  useEffect(() => {
    if (!enabled) return;
    const socket = createScoreboardSocket();
    const queryKey = ['public-scoreboard', eventId];
    let joinTimer: ReturnType<typeof setTimeout> | undefined;
    let retryDelay = JOIN_RETRY_DELAY;
    let connection = 0;
    setConnectedEvent(undefined);
    setUpdates(new Map());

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
        setConnectedEvent(eventId);
        // Снимок после join закрывает разрыв между предыдущим HTTP-запросом и подпиской.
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
      setConnectedEvent(undefined);
      void client.invalidateQueries({ queryKey });
    });
    socket.on('bout_score', update).on('bout_status', update);
    socket.connect();
    return () => {
      stopJoining();
      socket.removeAllListeners().disconnect();
    };
  }, [eventId, client, enabled]);

  const bouts = useMemo(() => {
    const latest = new Map((snapshot.data ?? []).map((bout) => [bout.id, bout]));
    updates.forEach((update, id) => {
      if (update.eventId === eventId && update.revision > (latest.get(id)?.revision ?? -1)) latest.set(id, update);
    });
    return latest;
  }, [eventId, snapshot.data, updates]);

  return { snapshot, connected, bouts };
}
