import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { MatPlayerHandle } from '../MatPlayer';
import { useArchivePosition, usePlaybackLink } from './progress';
import type { Recording } from './cards';

const storage = { getItem: jest.fn(), setItem: jest.fn(), removeItem: jest.fn() };
const card: Recording = {
  kind: 'record',
  key: 'r-episode',
  id: 'episode',
  title: 'Финал',
  sport: '',
  status: 'В записи',
  startedAt: '2026-10-10T12:00:00Z',
  art: 'arena',
  color: 'ink',
  orgSlug: 'a',
  streamSlug: 'b',
  href: '/watch/a/b/archive?broadcast=episode',
  seconds: 120,
  start: 12,
};
function Action() {
  const { href } = usePlaybackLink(card);
  return <a href={href}>Смотреть</a>;
}
function Player({ id, player }: { id?: string; player: { current: MatPlayerHandle } }) {
  useArchivePosition(player, '/public.m3u8', 12, id);
  return null;
}
let tree: ReactTestRenderer;
beforeEach(() => {
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: new EventTarget() });
});
afterEach(() => {
  act(() => tree.unmount());
  Reflect.deleteProperty(globalThis, 'localStorage');
  Reflect.deleteProperty(globalThis, 'window');
  jest.resetAllMocks();
});

it('восстанавливает время вместо пропуска заставки и работает при запрете локального хранения', () => {
  storage.getItem.mockReturnValue('34');
  act(() => {
    tree = create(<Action />);
  });
  expect(tree.root.findByType('a').props.href).toBe(card.href + '&t=34');
  storage.getItem.mockImplementation(() => {
    throw Error('Storage disabled');
  });
  act(() => {
    window.dispatchEvent(new Event('storage'));
  });
  expect(tree.root.findByType('a').props.href).toBe(card.href + '&t=12');
});

it.each([undefined, 'episode'])(
  'переходит к нужному кадру, пишет прогресс только при наличии публичного id (%p)',
  (id) => {
    const video = Object.assign(new EventTarget(), {
      duration: 120,
      currentTime: 0,
      paused: true,
      readyState: 0,
      seeking: false,
    });
    const seekTo = jest.fn();
    const player = { current: { getVideoElement: () => video, seekTo } as unknown as MatPlayerHandle };
    act(() => {
      tree = create(<Player id={id} player={player} />);
    });
    expect(seekTo).not.toHaveBeenCalled();
    video.readyState = 1;
    video.dispatchEvent(new Event('loadedmetadata'));
    expect(seekTo).toHaveBeenCalledWith(12);
    video.dispatchEvent(new Event('pause'));
    expect(storage.removeItem).not.toHaveBeenCalled();
    video.dispatchEvent(new Event('playing'));
    video.currentTime = 41.4;
    video.dispatchEvent(new Event('timeupdate'));
    video.currentTime = 120;
    video.dispatchEvent(new Event('ended'));
    if (id) {
      expect(storage.setItem).toHaveBeenCalledWith('liga-position-v1-r-episode', '41');
      expect(storage.removeItem).toHaveBeenCalledWith('liga-position-v1-r-episode');
    } else {
      expect(storage.setItem).not.toHaveBeenCalled();
      expect(storage.removeItem).not.toHaveBeenCalled();
    }
  }
);
