import { createRef } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import MatPlayer, { type MatPlayerHandle } from './MatPlayer';

const mockStart = jest.fn();
const mockStop = jest.fn();
const mockResume = jest.fn();
jest.mock('hls.js', () => class {
  static isSupported() { return true; }
  static Events: Record<string, string> = {};
  loadSource() {}
  attachMedia() {}
  on() {}
  destroy() {}
  latestLevelDetails = { edge: 8_080, age: 0.25 };
  latency = 190;
  startLoad = mockStart;
  stopLoad = mockStop;
  bufferingEnabled = false;
  resumeBuffering = mockResume;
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
