import type { MouseEvent } from 'react';

type LinkClick = MouseEvent<HTMLAnchorElement>;
type ReplayEntry = { from: string; to: string };
let pending: ReplayEntry | undefined;

function sameTab(event: LinkClick) {
  return event.button === 0 && !event.defaultPrevented && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

export function rememberReplay(event: LinkClick) {
  if (sameTab(event)) pending = { from: window.location.href, to: event.currentTarget.href };
}

// Параметр from бывает и в скопированной ссылке. Подтверждаем переход только
// внутри этой вкладки и сохраняем его именно у открытой записи в истории.
export function markReplayEntry() {
  const entry = pending;
  pending = undefined;
  if (entry && entry.to === window.location.href) {
    window.history.replaceState({ ...window.history.state, replayEntry: entry }, '');
  }
}

export function returnFromReplay(event: LinkClick) {
  const entry: ReplayEntry | undefined = window.history.state?.replayEntry;
  if (entry && sameTab(event) && entry.from === event.currentTarget.href && entry.to === window.location.href) {
    event.preventDefault();
    window.history.back();
  }
}
