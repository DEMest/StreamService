'use client';

import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiRequestError, retryRateLimitedRead, type ApiSchemas } from '@/lib/api';
import { createScoreboardSocket } from '@/lib/socket';
import { mergeTiming, type OverlaySettings, type Timeline, type Timing } from '@/lib/timing';

type Bout = ApiSchemas['PublicScoreboardBoutDto'];
type BoutUpdate = Bout & { eventId: string };
type BridgeUpdate = { eventId: string; points: Timing[]; bouts: Bout[] };
const JOIN_RETRY_DELAY = 1_000;
const MAX_JOIN_RETRY_DELAY = 15_000;

type Snapshot = ApiSchemas['CurrentScoreboardDto'];

function mergeBouts(...batches: Bout[][]) {
  const rows = new Map<string, Bout>();
  for (const batch of batches) {
    for (const bout of batch) {
      if (bout.revision > (rows.get(bout.id)?.revision ?? -1)) rows.set(bout.id, bout);
    }
  }
  return rows;
}

async function loadSchedule(eventId: string, signal: AbortSignal): Promise<Bout[]> {
  const url = `/v1/public/events/${encodeURIComponent(eventId)}/scoreboard?limit=100`;
  const bouts: Bout[] = [];
  let cursor: string | null = null;
  do {
    const page: ApiSchemas['ScoreboardPageDto'] = await api.get(
      cursor ? `${url}&cursor=${encodeURIComponent(cursor)}` : url, { signal },
    );
    bouts.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return bouts;
}

export function usePublicScoreboard(eventId: string, enabled = true, fullSchedule = false) {
  const client = useQueryClient();
  const [connectedEvent, setConnectedEvent] = useState<string>();
  const [updates, setUpdates] = useState<Map<string, BoutUpdate>>(() => new Map());
  const [points, setPoints] = useState<{ eventId: string; history: Timing[] }>();
  const [overlays, setOverlays] = useState(new Map<string, OverlaySettings & { eventId: string }>());
  const connected = enabled && connectedEvent === eventId;
  // Студия может изменить очередь без события сокета. Сверяем все страницы
  // только на самом табло, независимо от переподключений.
  const schedule = useQuery({
    queryKey: ['scoreboard-schedule', eventId],
    enabled: enabled && fullSchedule,
    queryFn: ({ signal }) => loadSchedule(eventId, signal),
    staleTime: Infinity,
    refetchInterval: 60_000,
    refetchOnMount: 'always',
    retry: retryRateLimitedRead,
  });
  const snapshot = useQuery({
    queryKey: ['public-scoreboard', eventId],
    enabled,
    queryFn: async ({ queryKey, signal }) => {
      const previous = client.getQueryData<Snapshot>(queryKey);
      const url = `/v1/public/events/${encodeURIComponent(eventId)}/scoreboard/current`;
      const start = Date.now();
      const next = await api.get<Snapshot>(previous ? `${url}?since=${previous.serverTime}` : url, { signal });
      return {
        serverTime: next.serverTime,
        timingVenueIds: next.timingVenueIds,
        overlays: next.overlays,
        offsetMs: next.serverTime - (start + Date.now()) / 2,
        timing: mergeTiming(previous?.timing.filter(p => next.timingVenueIds?.includes(p.venueId) ?? true) ?? [], next.timing),
        items: Array.from(mergeBouts(previous?.items ?? [], next.items).values()),
      };
    },
    refetchInterval: connected ? 60_000 : 3_000,
    retry: retryRateLimitedRead,
  });

  useEffect(() => {
    if (!enabled) return;
    const socket = createScoreboardSocket();
    const queryKey = ['public-scoreboard', eventId];
    let joinTimer: ReturnType<typeof setTimeout> | undefined;
    let scheduleTimer: ReturnType<typeof setTimeout> | undefined;
    let retryDelay = JOIN_RETRY_DELAY;
    let connection = 0;
    setConnectedEvent(undefined);
    setUpdates(new Map());
    setPoints(undefined);
    setOverlays(new Map());

    function applyBatch(message: BridgeUpdate) {
      if (message.eventId !== eventId) return;
      if (message.bouts.length) setUpdates(previous => {
        const next = new Map(previous);
        for (const bout of message.bouts) {
          if (bout.revision > (next.get(bout.id)?.revision ?? -1)) next.set(bout.id, { ...bout, eventId });
        }
        return next;
      });
      if (message.points.length) setPoints(prev => ({
        eventId, history: mergeTiming(prev?.eventId === eventId ? prev.history : [], message.points),
      }));
    }

    function update(message: BoutUpdate) {
      applyBatch({ eventId: message.eventId, bouts: [message], points: [] });
    }

    async function join(attemptConnection: number) {
      const response = await socket.timeout(1500).emitWithAck('join', { eventId, compact: true }).catch(() => undefined);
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
    socket.on('bridge_update', applyBatch);
    socket.on('overlay_update', (settings: OverlaySettings & { eventId: string }) => {
      if (settings.eventId !== eventId) return;
      setOverlays(previous => (previous.get(settings.venueId)?.assignmentVersion ?? -1) >= settings.assignmentVersion
        ? previous : new Map(previous).set(settings.venueId, settings));
    });
    socket.on('timing_update', (point: Timing & { eventId: string }) =>
      applyBatch({ eventId: point.eventId, bouts: [], points: [point] }));
    socket.on('schedule_changed', (message: { eventId: string }) => {
      if (message.eventId !== eventId) return;
      clearTimeout(scheduleTimer);
      scheduleTimer = setTimeout(() => {
        for (const key of ['scoreboard-schedule', 'public-bouts', 'public-event', 'bout-filters', 'public-scoreboard']) {
          void client.invalidateQueries({ queryKey: [key, eventId] });
        }
      }, 300);
    });
    socket.connect();
    return () => {
      stopJoining();
      clearTimeout(scheduleTimer);
      socket.removeAllListeners().disconnect();
    };
  }, [eventId, client, enabled]);

  const unavailable = snapshot.error instanceof ApiRequestError && [401, 403, 404].includes(snapshot.error.status);
  const bouts = useMemo(() => {
    if (unavailable) return new Map<string, Bout>();
    const latest = mergeBouts(fullSchedule ? schedule.data ?? [] : [], snapshot.data?.items ?? []);
    updates.forEach((update, id) => {
      if (update.eventId === eventId && update.revision > (latest.get(id)?.revision ?? -1)) latest.set(id, update);
    });
    if (fullSchedule && schedule.data) {
      // В накопленных снимках могут остаться удалённые пары. Быстрый старт
      // и результат показываем сразу, даже если их ещё нет в расписании.
      const scheduled = new Set(schedule.data.map(bout => bout.id));
      latest.forEach((bout, id) => {
        if (bout.status === 'waiting' && !scheduled.has(id)) latest.delete(id);
      });
    }
    return latest;
  }, [eventId, fullSchedule, schedule.data, snapshot.data, updates, unavailable]);

  const timelines = useMemo(() => {
    const rows = new Map<string, Timeline>();
    if (unavailable) return rows;
    const synced = snapshot.data;
    const timing = mergeTiming(synced?.timing ?? [], points?.eventId === eventId ? points.history : []);
    for (const point of timing) {
      if (synced?.timingVenueIds && !synced.timingVenueIds.includes(point.venueId) && point.at <= synced.serverTime) continue;
      let row = rows.get(point.venueId);
      if (!row) {
        const saved = synced?.overlays?.find(v => v.venueId === point.venueId);
        const change = overlays.get(point.venueId);
        // Запрос снимка мог начаться до сохранения оформления в Студии.
        const settings = change?.eventId === eventId && (!saved || change.assignmentVersion > saved.assignmentVersion)
          ? change : saved;
        row = { history: [], offsetMs: synced?.offsetMs ?? 0, settings };
        rows.set(point.venueId, row);
      }
      const settings = row.settings;
      row.history.push(settings && point.boutId && (settings.overlay !== point.overlay || settings.delayMs !== point.delayMs)
        ? { ...point, overlay: settings.overlay, delayMs: settings.delayMs } : point);
    }
    return rows;
  }, [snapshot.data, points, overlays, eventId, unavailable]);

  return { snapshot, connected, bouts, timelines, schedule };
}
