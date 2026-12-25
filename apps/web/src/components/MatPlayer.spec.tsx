import { createRef } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import MatPlayer, { type MatPlayerHandle } from './MatPlayer';

const mockStart = jest.fn();
const mockStop = jest.fn();
const mockResume = jest.fn();
let mockPlayer: {
  levels: { height: number }[];
  parsed: () => void;
  autoLevelCapping: number;
  bandwidthEstimate: number;
  abrEwmaDefaultEstimate: number;
  startLevel: number;
  nextLevel: number;
  nextAutoLevel: number;
  config: { autoStartLoad?: boolean; backBufferLength: number };
};
jest.mock('hls.js', () => class {
  static get DefaultConfig() { return { fragLoadPolicy: { default: { maxLoadTimeMs: 120000 } } }; }
  static isSupported() { return true; }
  static Events: Record<string, string> = { MANIFEST_PARSED: 'parsed' };
  levels: { height: number }[] = [];
  autoLevelCapping = -1;
  bandwidthEstimate = 250_000;
  abrEwmaDefaultEstimate = 500_000;
  startLevel = -1;
  nextLevel = -1;
  nextAutoLevel = -1;
  parsed = () => {};
  constructor(public config: typeof mockPlayer.config) { mockPlayer = this; }
  loadSource() {}
  attachMedia() {}
  on(name: string, handler: () => void) { if (name === 'parsed') this.parsed = handler; }
  destroy() {}
  latestLevelDetails = { edge: 8_080, age: 0.25 };
  latency = 190;
  startLoad = mockStart;
  stopLoad = mockStop;
  bufferingEnabled = false;
  resumeBuffering = mockResume;
});

it.each([true, false])('ограничивает повторы только для записи с кнопкой повтора, ручной повтор %s', manualRetry => {
  let tree!: ReactTestRenderer;
  try {
    act(() => {
      tree = create(<MatPlayer streamUrl="/vod.m3u8" viewMode="multicam" isArchive manualRetry={manualRetry} />, {
        createNodeMock: node => node.type === 'video' ? { play: jest.fn().mockResolvedValue(undefined) } : null,
      });
    });
    if (manualRetry) {
      expect(mockPlayer.config).toMatchObject({ fragLoadPolicy: { default: {
        maxLoadTimeMs: 120000, errorRetry: { maxNumRetry: 1 }, timeoutRetry: { maxNumRetry: 1 },
      } } });
    } else {
      expect(mockPlayer.config).not.toHaveProperty('fragLoadPolicy');
    }
  } finally { act(() => tree?.unmount()); }
});

it('после скачка видео измеряет отставание от последнего сегмента по текущему кадру', () => {
  const ref = createRef<MatPlayerHandle>();
  const video = { readyState: 4, currentTime: 8_060, seeking: false };
  let tree!: ReactTestRenderer;
  try {
    act(() => {
      tree = create(<MatPlayer ref={ref} streamUrl="/test.m3u8" viewMode="multicam" />, {
        createNodeMock: node => node.type === 'video' ? video : null,
      });
    });
    expect(ref.current!.getFrameTime()).toMatchObject({
      mediaMs: 8_060_000, liveEdgeMs: 8_080_000, latencyMs: 20_250,
    });
    video.seeking = true;
    expect(ref.current!.getFrameTime()).toBeNull();
  } finally {
    act(() => tree?.unmount());
  }
});

it.each([false, true])('на ручной паузе не даёт HLS сдвинуть кадр, архив = %s', isArchive => {
  const ref = createRef<MatPlayerHandle>();
  const video = { readyState: 4, currentTime: 15, pause: jest.fn(), play: jest.fn().mockResolvedValue(undefined) };
  let tree!: ReactTestRenderer;
  mockStart.mockClear();
  mockStop.mockClear();
  mockResume.mockClear();
  try {
    act(() => {
      tree = create(<MatPlayer ref={ref} streamUrl="/test.m3u8" viewMode="multicam" isArchive={isArchive} />, {
        createNodeMock: node => node.type === 'video' ? video : null,
      });
    });
    ref.current!.pause();
    expect(video.pause).toHaveBeenCalledTimes(1);
    expect(mockStop).toHaveBeenCalledTimes(isArchive ? 0 : 1);
    ref.current!.seekTo(13);
    // В WebKit ManagedMediaSource может остановить загрузку, пока запись на паузе.
    expect(mockResume).toHaveBeenCalledTimes(isArchive ? 1 : 0);
    expect(video.play).not.toHaveBeenCalled();
    ref.current!.play();
    expect(video.play).toHaveBeenCalledTimes(1);
    if (isArchive) expect(mockStart).not.toHaveBeenCalled();
    else expect(mockStart).toHaveBeenCalledWith(13, true);
  } finally {
    act(() => tree?.unmount());
  }
});

it.each([true, false])('отключает фоновую дорожку только в сетке, плитка = %s', gridTile => {
  const track = { enabled: true };
  const video = Object.assign(new EventTarget(), {
    audioTracks: [track], readyState: 1, paused: true, pause: jest.fn(), play: jest.fn().mockResolvedValue(undefined),
  });
  const render = (volume: number) => <MatPlayer streamUrl="/live.m3u8" viewMode="multicam"
    volume={volume} maxAutoHeight={gridTile ? 240 : 1080} gridTile={gridTile} paused={false} dvr />;
  let tree!: ReactTestRenderer;
  try {
    act(() => { tree = create(render(0), { createNodeMock: n => n.type === 'video' ? video : null }); });
    expect(track.enabled).toBe(true);
    if (gridTile) expect(video.play).not.toHaveBeenCalled();
    video.readyState = 2;
    video.dispatchEvent(new Event('loadeddata'));
    expect(track.enabled).toBe(!gridTile);
    expect(video.play).toHaveBeenCalledTimes(1);
    act(() => tree.update(render(.5)));
    expect(track.enabled).toBe(true);
  } finally { act(() => tree?.unmount()); }
});

it('ограничивает первую загрузку сетки и повышает качество на том же плеере при увеличении', () => {
  const video = { readyState: 4, currentTime: 19, pause: jest.fn(), play: jest.fn().mockResolvedValue(undefined) };
  const render = (height: number) => <MatPlayer streamUrl="/live.m3u8" viewMode="multicam" dvr
    maxAutoHeight={height} />;
  let tree!: ReactTestRenderer;
  try {
    mockStart.mockClear();
    act(() => { tree = create(render(480), { createNodeMock: n => n.type === 'video' ? video : null }); });
    const hls = mockPlayer;
    expect(hls.config.autoStartLoad).toBe(false);
    hls.levels = [240, 480, 720, 1080].map(height => ({ height }));
    act(() => hls.parsed());
    expect(mockStart).toHaveBeenCalledTimes(1);
    expect(hls.autoLevelCapping).toBe(1);
    expect(hls.startLevel).toBe(1);
    expect(hls.bandwidthEstimate).toBe(250_000);
    act(() => tree.update(render(1080)));
    expect(mockPlayer).toBe(hls);
    expect(hls.autoLevelCapping).toBe(3);
    expect(hls.nextAutoLevel).toBe(3);
    expect(hls.bandwidthEstimate).toBe(hls.abrEwmaDefaultEstimate);
    hls.bandwidthEstimate = 8_000_000;
    hls.nextLevel = 3;
    act(() => tree.update(render(240)));
    expect(hls.nextLevel).toBe(-1);
    expect(hls.autoLevelCapping).toBe(0);
    expect(hls.nextAutoLevel).toBe(0);
    expect(hls.bandwidthEstimate).toBe(8_000_000);
    expect(video.currentTime).toBe(19);
    expect(mockStart).toHaveBeenCalledTimes(1);
  } finally { act(() => tree?.unmount()); }
});

it.each([
  { heights: [0], target: 1080, level: -1 },
  { heights: [480, 1080], target: 1080, level: 1 },
  { heights: [720, 1080], target: 480, level: 0 },
])('до разбора плейлиста учитывает последний размер окна ($heights, $target)', ({ heights, target, level }) => {
  const video = { readyState: 4, currentTime: 15, pause: jest.fn(), play: jest.fn().mockResolvedValue(undefined) };
  const render = (height: number) => <MatPlayer streamUrl="/live.m3u8" viewMode="multicam" dvr
    maxAutoHeight={height} />;
  let tree!: ReactTestRenderer;
  try {
    mockStart.mockClear();
    act(() => { tree = create(render(240), { createNodeMock: n => n.type === 'video' ? video : null }); });
    const hls = mockPlayer;
    act(() => tree.update(render(target)));
    hls.levels = heights.map(height => ({ height }));
    act(() => hls.parsed());
    expect(hls.autoLevelCapping).toBe(level);
    expect(hls.startLevel).toBe(level);
    expect(mockPlayer).toBe(hls);
    expect(mockStart).toHaveBeenCalledTimes(1);
    expect(video.play).toHaveBeenCalled();
  } finally { act(() => tree?.unmount()); }
});
