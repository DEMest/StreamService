export function channelName(stream: { name: string; slug: string }) {
  return stream.name?.trim() || stream.slug || 'Основной поток';
}

export function recordingPaused(stream: {
  isLive: boolean; recordingEnabled: boolean; recordingMode?: string; currentBroadcastId?: string | null;
}) {
  return !stream.isLive && stream.recordingEnabled && stream.recordingMode === 'manual' && !!stream.currentBroadcastId;
}
