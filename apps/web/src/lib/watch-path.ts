// Старые потоки без slug используют страницы организации и её архива.
// Пустой сегмент в /watch/...//archive не является отдельным маршрутом.
export function watchPath(orgSlug: string, streamSlug: string) {
  const org = `/watch/${encodeURIComponent(orgSlug)}`;
  return streamSlug ? `${org}/${encodeURIComponent(streamSlug)}` : org;
}

export function archivePath(orgSlug: string, streamSlug: string, broadcastId: string) {
  return `${watchPath(orgSlug, streamSlug)}/archive?broadcast=${encodeURIComponent(broadcastId)}`;
}
