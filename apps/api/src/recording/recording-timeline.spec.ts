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

  it('сохраняет смещение при склейке границы сегментов и ждёт архив при разрыве в эфире', () => {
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
    expect(recordingWindow([first], startMs + 110_000, startMs + 120_500, 'archive')).toEqual({
      offsetSeconds: 110, durationSeconds: 10,
    });
  });

  it('в готовом архиве оставляет от начала схватки до первого обрыва, даже если сигнал вернулся', () => {
    const resumed = { startMs: startMs + 315_000, offsetSeconds: 300, durationSeconds: 35 };
    const timeline = [first, second, resumed];
    expect(recordingWindow(timeline, startMs + 100_000, startMs + 330_000, 'archive')).toEqual({
      offsetSeconds: 100, durationSeconds: 200, interruptedAtMs: startMs + 300_000,
    });
    expect(recordingWindow(timeline, startMs + 280_000, startMs + 310_000, 'archive')).toEqual({
      offsetSeconds: 280, durationSeconds: 20, interruptedAtMs: startMs + 300_000,
    });
    expect(recordingWindow(timeline, startMs + 320_000, startMs + 325_000, 'archive')).toEqual({
      offsetSeconds: 305, durationSeconds: 5,
    });
  });

  it('сохраняет доступное начало, когда исходник окончательно оборвался раньше финиша', () => {
    expect(recordingWindow([first], startMs + 115_000, startMs + 140_000, 'archive')).toEqual({
      offsetSeconds: 115, durationSeconds: 5, interruptedAtMs: startMs + 120_000,
    });
    expect(recordingWindow([first], startMs + 120_000, startMs + 140_000, 'archive')).toBeUndefined();
  });

  it('не подменяет пропущенный старт поздним видео и не обрезает по противоречивым часам', () => {
    const resumed = { ...second, startMs: second.startMs + 10_000 };
    expect(recordingWindow([first, resumed], startMs + 125_000, startMs + 140_000, 'archive')).toBeUndefined();
    const overlap = { ...second, startMs: second.startMs - 10_000 };
    expect(recordingWindow([first, overlap], startMs + 105_000, startMs + 140_000, 'archive')).toBeUndefined();
    expect(recordingWindow([first], startMs - 5000, startMs + 140_000, 'archive')).toBeUndefined();
  });
});
