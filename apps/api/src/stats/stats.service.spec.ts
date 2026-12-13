import axios from 'axios';
import { Registry } from 'prom-client';
import { parseFfmpegProgress } from './ffmpeg-progress';
import { metricName, StatsMetrics } from './stats.metrics';
import { StatsService } from './stats.service';

describe('StatsService и Prometheus', () => {
  const name = 'live/club/mat';
  const publisher = { id: 'publisher', path: name, msRTT: 17 };
  const path = { name, ready: true, source: { type: 'srtConn', id: publisher.id }, bytesReceived: 100 };
  let registry: Registry;
  let metrics: StatsMetrics;
  let service: StatsService;
  let paths: (typeof path)[];
  let progress: jest.SpyInstance;

  beforeEach(() => {
    jest.useFakeTimers();
    paths = [path];
    jest.spyOn(axios, 'get').mockImplementation(async (url) => {
      const items = url.endsWith('/paths/list') ? paths
        : url.endsWith('/srtconns/list') ? [publisher]
        : url.endsWith('/rtspsessions/list') ? [{ id: 'reader', path: name }]
        : [];
      return { data: { items } };
    });
    registry = new Registry();
    metrics = new StatsMetrics(registry);
    service = new StatsService(metrics);
    progress = jest.spyOn(service as any, 'readProgress')
      .mockReturnValue(parseFfmpegProgress('speed=0.92x\ndrop_frames=4\nprogress=continue\n'));
  });

  afterEach(() => {
    service.onModuleDestroy();
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  const tick = () => jest.advanceTimersByTimeAsync(2000);

  it('использует SRT-публикатора, даже если на том же пути есть читатель RTSP', async () => {
    await tick();
    expect(progress).toHaveBeenCalledTimes(1);
    expect(await registry.metrics()).toContain(`${metricName.rtt}{path="${name}"} 17`);
    expect(service.getSnapshot(name, 0).srt?.rttMs).toBe(17);
  });

  it.each(['offline', 'removed'])('снимает все ряды после %s и начинает заново с нулевой дельты', async (state) => {
    await tick();
    paths = [{ ...path, bytesReceived: 300 }];
    await tick();
    expect(await registry.metrics()).toContain(`${metricName.bytes}{path="${name}"} 200`);
    paths = state === 'offline' ? [{ ...path, ready: false }] : [];
    await tick();
    expect((await registry.getMetricsAsJSON()).flatMap((metric) => metric.values)).toEqual([]);
    paths = [{ ...path, bytesReceived: 800 }];
    await tick();
    expect(await registry.metrics()).toContain(`${metricName.bytes}{path="${name}"} 0`);
  });

  it('не продлевает низкий RTF при сбое опроса и сохраняет базу счётчиков', async () => {
    await tick();
    jest.mocked(axios.get).mockRejectedValueOnce(new Error('timeout'));
    await tick();
    expect(await registry.metrics()).not.toContain(`${metricName.speed}{`);
    expect(service.worstEncodeSpeed()).toBeNull();
    paths = [{ ...path, bytesReceived: 250 }];
    await tick();
    expect(await registry.metrics()).toContain(`${metricName.bytes}{path="${name}"} 150`);
  });

  it('сбой экспортёра не мешает дашборду и старым оповещениям', async () => {
    jest.spyOn(metrics, 'observe').mockImplementation(() => { throw new Error('registry'); });
    await tick();
    expect(service.getSnapshot(name, 0)).toMatchObject({ connected: true, live: true });
    expect(service.worstEncodeSpeed()).toBe(0.92);
  });
});
