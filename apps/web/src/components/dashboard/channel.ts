export function channelName(stream: { name: string; slug: string }) {
  return stream.name?.trim() || stream.slug || 'Основной поток';
}
