import type { ApiSchemas } from './api';
import type { PlayerViewMode } from '@/components/ViewSwitcher';

const QUAD_VIEWS: PlayerViewMode[] = ['multicam', 'cam1', 'cam2', 'cam3', 'cam4'];

export function boutMedia(bout: ApiSchemas['BoutCardDto']) {
  // URL относится к ковру. Для ожидающей или завершённой схватки это
  // мог бы быть эфир совсем другой пары.
  const hlsUrl = bout.status === 'live' ? bout.hlsUrl : null;
  const thumbnailUrl = bout.status === 'live' ? bout.thumbnailUrl : null;
  const viewMode = QUAD_VIEWS[bout.quad ?? 0] ?? 'multicam';
  const chat = hlsUrl?.match(
    /^(?:https:\/\/[^/]+)?\/api\/v1\/public\/orgs\/([^/]+)(?:\/streams\/([^/]+))?\/live\/hls\/master\.m3u8$/,
  );

  return { hlsUrl, thumbnailUrl, viewMode, chat: chat ? { orgSlug: chat[1], streamSlug: chat[2] } : null };
}
