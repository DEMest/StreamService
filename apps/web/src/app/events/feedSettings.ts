import type { FeedMode, Filters } from './TournamentControls';

export interface FeedSettings {
  mode: FeedMode;
  q: string;
  filters: Filters;
}

export const settingsKey = 'tournament-feed:settings';
export const selectedEventKey = 'tournament-feed:selected-event';
export const initialSettings: FeedSettings = { mode: 'live', q: '', filters: {} };

export function saveFeed(settings: FeedSettings, selectedId: string | null) {
  try {
    sessionStorage.setItem(settingsKey, JSON.stringify(settings));
    if (selectedId) sessionStorage.setItem(selectedEventKey, selectedId);
    else sessionStorage.removeItem(selectedEventKey);
  } catch {
    // Лента работает и в браузере с заблокированным хранилищем.
  }
}
