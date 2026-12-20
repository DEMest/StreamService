import { createRef } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import MatPlayer, { type MatPlayerHandle } from './MatPlayer';

const mockStart = jest.fn();
const mockStop = jest.fn();
jest.mock('hls.js', () => class {
  static isSupported() { return true; }
  static Events: Record<string, string> = {};
  loadSource() {}
  attachMedia() {}
  on() {}
  destroy() {}
  startLoad = mockStart;
  stopLoad = mockStop;
});

it.each([false, true])('на ручной паузе не даёт HLS сдвинуть кадр, архив = %s', isArchive => {
  const ref = createRef<MatPlayerHandle>();
  const video = { readyState: 4, currentTime: 15, pause: jest.fn(), play: jest.fn().mockResolvedValue(undefined) };
  let tree!: ReactTestRenderer;
  mockStart.mockClear();
  mockStop.mockClear();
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
    ref.current!.play();
    expect(video.play).toHaveBeenCalledTimes(1);
    if (isArchive) expect(mockStart).not.toHaveBeenCalled();
    else expect(mockStart).toHaveBeenCalledWith(13, true);
  } finally {
    act(() => tree?.unmount());
  }
});
