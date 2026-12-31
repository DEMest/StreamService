import type { ApiSchemas } from './api';
import type { CompositeViewMode } from '@/components/ViewSwitcher';

const QUAD_VIEWS: CompositeViewMode[] = ['multicam', 'cam1', 'cam2', 'cam3', 'cam4'];
export const QUAD = {
  cam1: [0, 0], cam2: [1, 0], cam3: [0, 1], cam4: [1, 1],
} as const;

export function venueViewMode(quad: number | null) {
  return QUAD_VIEWS[quad ?? 0] ?? 'multicam';
}

export function boutMedia(bout: ApiSchemas['BoutCardDto']) {
  if (bout.status === 'finished') {
    return {
      hlsUrl: bout.recording?.hlsUrl ?? null,
      viewMode: venueViewMode(bout.recording?.quad ?? null),
      thumbnailUrl: null,
      chat: null,
    };
  }
  // URL относится к ковру. Для ожидающей или завершённой схватки это
  // мог бы быть эфир совсем другой пары.
  const hlsUrl = bout.status === 'live' ? bout.hlsUrl : null;
  const thumbnailUrl = bout.status === 'live' ? bout.thumbnailUrl : null;
  const viewMode = venueViewMode(bout.quad);
  return { hlsUrl, thumbnailUrl, viewMode, chat: liveChat(hlsUrl) };
}

export function liveChat(hlsUrl: string | null) {
  const chat = hlsUrl?.match(
    /^(?:https:\/\/[^/]+)?\/api\/v1\/public\/orgs\/([^/]+)(?:\/streams\/([^/]+))?\/live\/hls\/master\.m3u8$/,
  );

  return chat ? { orgSlug: chat[1], streamSlug: chat[2] } : null;
}
