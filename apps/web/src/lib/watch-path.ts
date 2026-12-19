// Старые потоки без slug используют страницы организации и её архива.
// Пустой сегмент в /watch/...//archive не является отдельным маршрутом.
export function watchPath(orgSlug: string, streamSlug: string) {
  return streamSlug ? `/watch/${orgSlug}/${streamSlug}` : `/watch/${orgSlug}`;
}
