import { PrismaService } from '../prisma/prisma.service';
import { LiveEventsController } from './live-events.controller';

it('повторяет снимок при подключении, рассылает только изменения и останавливается без клиентов', async () => {
  jest.useFakeTimers();
  const query = jest.fn().mockResolvedValueOnce([]).mockResolvedValue([{ id: 'one' }]);
  const feed = new LiveEventsController({ $queryRaw: query } as unknown as PrismaService);
  const a: string[] = [];
  const b: string[] = [];
  const first = feed.listen().subscribe(row => a.push(String(row.data)));
  try {
    await jest.advanceTimersByTimeAsync(1);
    const second = feed.listen().subscribe(row => b.push(String(row.data)));
    await jest.advanceTimersByTimeAsync(4000);
    expect(query).toHaveBeenCalledTimes(3);
    expect(a).toEqual(['{"live":[]}', '{"live":["one"]}']);
    expect(b).toEqual(a);
    second.unsubscribe();
    first.unsubscribe();
    await jest.advanceTimersByTimeAsync(20000);
    expect(query).toHaveBeenCalledTimes(3);
  } finally {
    first.unsubscribe();
    jest.useRealTimers();
  }
});
