import { recordingStartMs, recordingWindow } from './recording-timeline';

describe('таймлайн записей ковра', () => {
  const startMs = recordingStartMs('seg-0001-2026-12-10_10-20-30.mp4')!;
  const first = { startMs, offsetSeconds: 0, durationSeconds: 120 };
  const second = { startMs: startMs + 120_000, offsetSeconds: 120, durationSeconds: 180 };

  it('читает часы MediaMTX как UTC и пропускает строки со старым именованием', () => {
    expect(startMs).toBe(Date.UTC(2026, 11, 10, 10, 20, 30));
    expect(recordingStartMs('2026-12-10_10-20-30.mp4')).toBe(startMs);
    expect(recordingStartMs('seg-0001.mp4')).toBeUndefined();
  });

  it('сохраняет смещение при склейке границы сегментов и не выдаёт запись через разрыв', () => {
    expect(recordingWindow([first, second], startMs + 100_000, startMs + 150_000)).toEqual({
      offsetSeconds: 100, durationSeconds: 50,
    });
    const afterBreak = { ...second, startMs: second.startMs + 10_000 };
    expect(recordingWindow([first, afterBreak], startMs + 100_000, startMs + 150_000)).toBeUndefined();
    expect(recordingWindow([first, afterBreak], startMs + 140_000, startMs + 150_000)).toEqual({
      offsetSeconds: 130, durationSeconds: 10,
    });
  });

  it('ждёт дописанный конец во время эфира и допускает округление часов готового архива', () => {
    expect(recordingWindow([first], startMs + 110_000, startMs + 120_500)).toBeUndefined();
    expect(recordingWindow([first], startMs + 110_000, startMs + 120_500, 1000)).toEqual({
      offsetSeconds: 110, durationSeconds: 10,
    });
  });
});
