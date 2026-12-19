import { Registry } from 'prom-client';
import { QoeMetrics, qoeMetricName } from './qoe.metrics';
import { QoeService, percentile } from './qoe.service';

async function read(
  registry: Registry,
  name: string,
  labels?: Record<string, string>,
): Promise<number | undefined> {
  const metrics = await registry.getMetricsAsJSON();
  const metric = metrics.find((item) => item.name === name);
  if (!labels) return metric?.values[0]?.value;
  return metric?.values.find((sample) =>
    Object.entries(labels).every(([key, value]) => sample.labels[key] === value),
  )?.value;
}

describe('QoeService', () => {
  let registry: Registry;
  let svc: QoeService;

  const findMany = jest.fn();

  beforeEach(async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-08-29T12:00:00Z'));
    registry = new Registry();
    findMany.mockReset().mockResolvedValue([
      { org: { slug: 'club' }, slug: 'court-a' },
      { org: { slug: 'club' }, slug: 'court-b' },
    ]);
    svc = new QoeService(new QoeMetrics(registry), { stream: { findMany } } as never);
    await svc.refreshLiveStreams();
  });
  afterEach(() => jest.useRealTimers());

  const report = (clientId: string, over: Record<string, unknown> = {}) => ({
    streamKey: 'club/court-a',
    clientId,
    rendition: 'p720',
    stalls: 0,
    fragLoadMs: 100,
    ...over,
  }) as Parameters<QoeService['ingest']>[0];

  it('считает каждого клиента один раз, сколько бы отчётов он ни прислал', () => {
    svc.ingest(report('a'));
    svc.ingest(report('a'));
    svc.ingest(report('b'));
    expect(svc.snapshot().players).toBe(2);
  });

  it('забывает клиента, переставшего слать отчёты', () => {
    svc.ingest(report('a'));
    jest.advanceTimersByTime(46_000);
    expect(svc.snapshot().players).toBe(0);
  });

  it('доля подвисающих считается по клиентам, а не по отчётам', () => {
    svc.ingest(report('a', { stalls: 3 }));
    svc.ingest(report('b'));
    svc.ingest(report('c'));
    svc.ingest(report('d'));
    expect(svc.snapshot().stallingShare).toBeCloseTo(0.25);
  });

  it('раскладывает клиентов по качествам', () => {
    svc.ingest(report('a', { rendition: 'hd' }));
    svc.ingest(report('b', { rendition: 'p720' }));
    svc.ingest(report('c', { rendition: 'p720' }));
    const s = svc.snapshot();
    expect(s.byRendition.get('p720')).toBe(2);
    expect(s.byRendition.get('hd')).toBe(1);
  });

  it('раскладывает клиентов по стримам', () => {
    svc.ingest(report('a'));
    svc.ingest(report('b', { streamKey: 'club/court-b' }));
    svc.ingest(report('c', { streamKey: 'club/court-b' }));
    expect(svc.snapshot().byStream.get('club/court-b')).toBe(2);
  });

  it('отдаёт 95-й перцентиль загрузки фрагмента, а не среднее', () => {
    for (let i = 1; i <= 100; i++) svc.ingest(report(`c${i}`, { fragLoadMs: i * 10 }));
    expect(svc.snapshot().fragLoadP95).toBe(950);
  });

  it('без отчётов перцентиль равен null, а не нулю', () => {
    expect(svc.snapshot().fragLoadP95).toBeNull();
  });

  it('свежий отчёт продлевает жизнь клиента', () => {
    svc.ingest(report('a'));
    jest.advanceTimersByTime(30_000);
    svc.ingest(report('a'));
    jest.advanceTimersByTime(30_000);
    expect(svc.snapshot().players).toBe(1);
  });

  it('пишет долю подвисаний в gauge тем же числом, что и снимок', async () => {
    svc.ingest(report('a', { stalls: 3 }));
    svc.ingest(report('b'));
    svc.ingest(report('c'));
    svc.ingest(report('d'));
    const snap = svc.snapshot();
    expect(await read(registry, qoeMetricName.stallingShare)).toBeCloseTo(snap.stallingShare);
  });

  it('не кладёт идентификатор вкладки в лейблы', async () => {
    svc.ingest(report('tab-secret-id'));
    svc.snapshot();
    const text = await registry.metrics();
    expect(text).not.toContain('tab-secret-id');
    expect(text).not.toContain('client');
  });

  it('не учитывает неизвестный ключ с тем же slug и снимает ряд после окончания эфира', async () => {
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { isLive: true } }));
    svc.ingest(report('a'));
    svc.ingest(report('b', { streamKey: 'other/court-a', stalls: 1 }));
    expect(svc.snapshot()).toMatchObject({ players: 1, stallingShare: 0 });
    expect(await registry.metrics()).not.toContain('other/court-a');
    expect(findMany).toHaveBeenCalledTimes(1);

    findMany.mockResolvedValueOnce([]);
    await svc.refreshLiveStreams();
    svc.ingest(report('a'));
    expect(svc.snapshot().players).toBe(0);
    expect(await read(registry, qoeMetricName.players, { stream: 'club/court-a' })).toBeUndefined();
  });

  it('сохраняет список эфиров при сбое БД и принимает legacy-ключ после обновления', async () => {
    findMany.mockRejectedValueOnce(new Error('offline'));
    await expect(svc.refreshLiveStreams()).rejects.toThrow('offline');
    svc.ingest(report('a'));
    expect(svc.snapshot().players).toBe(1);

    findMany.mockResolvedValueOnce([{ org: { slug: 'club' }, slug: '' }]);
    await svc.refreshLiveStreams();
    svc.ingest(report('b', { streamKey: 'club/' }));
    expect(svc.snapshot().byStream).toEqual(new Map([['club/', 1]]));
  });

  it('снимает ряд после истечения TTL последнего зрителя стрима', async () => {
    svc.ingest(report('a'));
    svc.ingest(report('b', { streamKey: 'club/court-b', rendition: 'hd' }));
    svc.snapshot();
    expect(await read(registry, qoeMetricName.players, { stream: 'club/court-a' })).toBe(1);
    expect(await read(registry, qoeMetricName.players, { stream: 'club/court-b' })).toBe(1);
    expect(await read(registry, qoeMetricName.rendition, { rendition: 'p720' })).toBe(1);
    expect(await read(registry, qoeMetricName.online)).toBe(2);

    jest.advanceTimersByTime(30_000);
    svc.ingest(report('a'));
    jest.advanceTimersByTime(20_000);
    svc.snapshot();

    expect(await read(registry, qoeMetricName.players, { stream: 'club/court-a' })).toBe(1);
    expect(await read(registry, qoeMetricName.players, { stream: 'club/court-b' })).toBeUndefined();
    expect(await read(registry, qoeMetricName.rendition, { rendition: 'hd' })).toBeUndefined();
    expect(await read(registry, qoeMetricName.online)).toBe(1);
  });

  it('не заводит ряд для качества вне лесенки', async () => {
    svc.ingest(report('a', { rendition: 'hd' }));
    svc.ingest(report('b', { rendition: 'mystery' }));
    const snap = svc.snapshot();
    expect(snap.byRendition.get('mystery')).toBe(1);
    expect(await read(registry, qoeMetricName.rendition, { rendition: 'hd' })).toBe(1);
    expect(await read(registry, qoeMetricName.rendition, { rendition: 'mystery' })).toBeUndefined();
  });

  it('снимает перцентиль, когда загрузок не осталось', async () => {
    expect(await read(registry, qoeMetricName.fragLoadP95)).toBeUndefined();
    svc.snapshot();
    expect(await read(registry, qoeMetricName.fragLoadP95)).toBeUndefined();
    expect(await read(registry, qoeMetricName.stallingShare)).toBe(0);
    expect(await read(registry, qoeMetricName.online)).toBe(0);

    svc.ingest(report('a', { fragLoadMs: 400 }));
    svc.snapshot();
    expect(await read(registry, qoeMetricName.fragLoadP95)).toBe(400);

    jest.advanceTimersByTime(46_000);
    svc.snapshot();
    expect(await read(registry, qoeMetricName.fragLoadP95)).toBeUndefined();
    expect(await read(registry, qoeMetricName.online)).toBe(0);
  });
});

describe('percentile', () => {
  it('на пустом наборе возвращает null', () => {
    expect(percentile([], 0.95)).toBeNull();
  });

  it('на одном значении возвращает его же', () => {
    expect(percentile([42], 0.95)).toBe(42);
  });

  it('не зависит от порядка входных данных', () => {
    expect(percentile([5, 1, 4, 2, 3], 0.5)).toBe(3);
  });
});
