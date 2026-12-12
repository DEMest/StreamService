import { Registry } from 'prom-client';
import { metricName, StatsMetrics, StreamObservation } from './stats.metrics';

const path = 'live/club/court-a';

function obs(over: Partial<StreamObservation> = {}): StreamObservation {
  return { path, bytesReceived: 0, framesInError: 0, speed: null, dropFrames: null, srt: 'keep', ...over };
}

async function read(registry: Registry, name: string, labeled: string | false = path): Promise<number | undefined> {
  const metrics = await registry.getMetricsAsJSON();
  const metric = metrics.find((item) => item.name === name);
  if (labeled === false) return metric?.values[0]?.value;
  return metric?.values.find((sample) => sample.labels.path === labeled)?.value;
}

describe('StatsMetrics', () => {
  let registry: Registry;
  let metrics: StatsMetrics;

  beforeEach(() => {
    registry = new Registry();
    metrics = new StatsMetrics(registry);
  });

  it('ставит скорость и снимает ряд вместе с путём', async () => {
    metrics.observe(obs({ speed: 0.85 }));
    expect(await read(registry, metricName.speed)).toBe(0.85);
    metrics.forget(path);
    expect(await read(registry, metricName.speed)).toBeUndefined();
  });

  it('копит дельту и не уменьшается, когда MediaMTX обнуляет счётчик', async () => {
    metrics.observe(obs({ bytesReceived: 1_000, framesInError: 5, dropFrames: 10, speed: 1 }));
    expect(await read(registry, metricName.bytes)).toBeUndefined();

    metrics.observe(obs({ bytesReceived: 1_500, framesInError: 8, dropFrames: 14, speed: 0.9 }));
    expect(await read(registry, metricName.bytes)).toBe(500);
    expect(await read(registry, metricName.errors)).toBe(3);
    expect(await read(registry, metricName.dropped)).toBe(4);

    metrics.observe(obs({ bytesReceived: 100, framesInError: 1, dropFrames: 2, speed: 1 }));
    expect(await read(registry, metricName.bytes)).toBe(500);

    metrics.observe(obs({ bytesReceived: 140, framesInError: 2, dropFrames: 3, speed: 1 }));
    expect(await read(registry, metricName.bytes)).toBe(540);
    expect(await read(registry, metricName.errors)).toBe(4);
    expect(await read(registry, metricName.dropped)).toBe(5);
  });

  it('копит пакеты SRT, держит их без коннекта и снимает, когда это уже не SRT', async () => {
    metrics.observe(obs({ srt: { packetsReceived: 100, packetsLost: 1, packetsDropped: 2, rttMs: 12 } }));
    expect(await read(registry, metricName.srtRx)).toBeUndefined();
    expect(await read(registry, metricName.rtt)).toBe(12);

    metrics.observe(obs({ srt: { packetsReceived: 160, packetsLost: 5, packetsDropped: 4, rttMs: 18 } }));
    expect(await read(registry, metricName.srtRx)).toBe(60);
    expect(await read(registry, metricName.srtLost)).toBe(4);
    expect(await read(registry, metricName.srtDrop)).toBe(2);
    expect(await read(registry, metricName.rtt)).toBe(18);

    metrics.observe(obs({ srt: 'keep' }));
    expect(await read(registry, metricName.srtLost)).toBe(4);

    const rtmp = 'live/club/rtmp';
    metrics.observe(obs({ path: rtmp, speed: 1.02, dropFrames: 3, bytesReceived: 100, srt: 'none' }));
    metrics.observe(obs({ path: rtmp, speed: 1.02, dropFrames: 5, bytesReceived: 250, srt: 'none' }));
    expect(await read(registry, metricName.speed, rtmp)).toBe(1.02);
    expect(await read(registry, metricName.dropped, rtmp)).toBe(2);
    expect(await read(registry, metricName.bytes, rtmp)).toBe(150);
    expect(await read(registry, metricName.srtRx, rtmp)).toBeUndefined();

    metrics.observe(obs({ srt: 'none' }));
    expect(await read(registry, metricName.srtRx)).toBeUndefined();
    expect(await read(registry, metricName.rtt)).toBeUndefined();

    metrics.observe(obs({ srt: { packetsReceived: 5, packetsLost: 1, packetsDropped: 0, rttMs: 9 } }));
    metrics.observe(obs({ srt: { packetsReceived: 8, packetsLost: 2, packetsDropped: 0, rttMs: 9 } }));
    expect(await read(registry, metricName.srtLost)).toBe(1);
  });

  it('снимает худшую скорость, когда кодировать нечего', async () => {
    metrics.setWorstEncodeSpeed(0.91);
    expect(await read(registry, metricName.worst, false)).toBe(0.91);
    metrics.setWorstEncodeSpeed(null);
    expect(await read(registry, metricName.worst, false)).toBeUndefined();
  });
});
