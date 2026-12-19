import axios from 'axios';
import { CatalogCache } from './catalog-cache';
import { CatalogHttp, retryDelay } from './catalog-http';
import { reference, sourceId } from './catalog-source';
import { countryCode, latin } from './catalog-text';
import { knownCity } from './city-directory';
import { historicalCalendar, historicMedals } from './historical.source';
import { UwwSource } from './uww.source';
import { uwwEvent, uwwMatch } from './uww-data';
import { flight, pageField, readActions } from './uww-page';

const id = '11111111-2222-3333-4444-555555555555';
const event = {
  id, slug: 'test-cup', title: 'Cup', date: { start: '2021-10-11', end: '2021-10-13' },
  location: { city: [{ name: 'Test', country: { iso_code: 'KAZ' } }] },
  sport: ['fs'], age: ['u17'], is_live: true, streaming_available: true, schedule_url: 'https://other.invalid/link.pdf',
};
const athlete = { id: '42', slug: 'example', name: { firstname: 'A', lastname: 'Test' }, birth_date: '2000-01-01' };

describe('источники спортивных данных', () => {
  const prior = process.env.CATALOG_UWW_ENABLED;
  beforeEach(() => { process.env.CATALOG_UWW_ENABLED = 'true'; });
  afterEach(() => {
    jest.restoreAllMocks();
    if (prior === undefined) delete process.env.CATALOG_UWW_ENABLED;
    else process.env.CATALOG_UWW_ENABLED = prior;
  });

  it('совмещает тысячу чтений года и не выдаёт наличие видео за эфир', async () => {
    const request = jest.fn().mockResolvedValue(JSON.stringify({ json: [event, { ...event, slug: '../foo' }] }));
    const provider = new UwwSource({ request } as unknown as CatalogHttp, new CatalogCache());
    const [events] = await Promise.all(Array.from({ length: 1000 }, () => provider.calendar(2021)));
    expect(request).toHaveBeenCalledTimes(1);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ active: false, countryCode: 'KZ', disciplines: ['Вольная борьба'] });
    expect(events[0].scheduleUrl).toBeUndefined();
    expect(reference(sourceId(events[0]), 'event')).toEqual({ source: 'uww', externalId: id, slug: 'test-cup' });
    expect(await provider.running()).toMatchObject([{ active: true }]);
  });

  it('берёт резервную карточку только из ещё доступного календаря и не продлевает его жизнь', async () => {
    const request = jest.fn().mockResolvedValue(JSON.stringify({ json: [event] }));
    const provider = new UwwSource({ request } as unknown as CatalogHttp, new CatalogCache());
    const clock = jest.spyOn(Date, 'now').mockReturnValue(2000);
    const [item] = await provider.calendar(2021);
    expect(provider.cachedEvent(item)).toMatchObject({ title: event.title, active: false });
    expect(provider.cachedEvent({ ...item, slug: 'other' })).toBeUndefined();
    process.env.CATALOG_UWW_ENABLED = 'false';
    expect(provider.cachedEvent(item)).toBeUndefined();
    process.env.CATALOG_UWW_ENABLED = 'true';
    clock.mockReturnValue(2000 + 32 * 86400 * 1000);
    expect(provider.cachedEvent(item)).toBeUndefined();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('запрашивает рейтинг нужной дисциплины и выбирает лучшее место без дублей', async () => {
    const request = jest.fn(async (_host, _url, { json }) => {
      const row = { athlete, rank: 7, weight_category: { sport: json.sport, age: 'senior', weight: '67' } };
      return JSON.stringify({ json: [row, { ...row, rank: 3 }] });
    });
    const provider = new UwwSource({ request } as unknown as CatalogHttp, new CatalogCache());
    expect(await provider.athletes('', 1, 'Греко-римская борьба')).toMatchObject({
      items: [{ rank: 3, weightClass: '67 кг', discipline: 'Греко-римская борьба' }], more: false,
    });
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith('rpc', '/rpc/v1/athlete/rankings', {
      json: { sportGroup: 'olympic', sport: 'gr', season: new Date().getUTCFullYear(), limit: 10 },
    });
    const all = await provider.athletes('', 1);
    expect(all.items).toHaveLength(1);
    expect(request.mock.calls.map(([, , body]) => body.json.sport).sort()).toEqual(['fs', 'gr', 'ww']);
  });

  it('продолжает рейтинг со следующего места и не загружает весь сезон на первом экране', async () => {
    const request = jest.fn(async (_host, _url, { json }) => JSON.stringify({
      json: Array.from({ length: json.limit * 10 }, (_, n) => ({
        athlete: { ...athlete, id: String(n + 1) }, rank: Math.floor(n / 10) + 1,
        weight_category: { sport: json.sport, age: 'senior', weight: String(60 + n % 10) },
      })),
    }));
    const provider = new UwwSource({ request } as unknown as CatalogHttp, new CatalogCache());
    const pages = await Promise.all([1, 2, 3].map(page => provider.athletes('', page, 'WW')));
    expect(pages.map(page => page.items.length)).toEqual([40, 40, 40]);
    expect(new Set(pages.flatMap(page => page.items.map(i => i.id))).size).toBe(120);
    expect(pages[2].items[39]).toMatchObject({ discipline: 'Женская борьба', rank: 12 });
    expect(request.mock.calls.map(([, , body]) => body.json.limit)).toEqual([10, 40]);
  });

  it('распознаёт транслитерацию и отбрасывает личные поля при поиске', async () => {
    const request = jest.fn().mockResolvedValue(JSON.stringify({ json: { items: [athlete], meta: { count: 1 } } }));
    const provider = new UwwSource({ request } as unknown as CatalogHttp, new CatalogCache());
    expect(latin(' САДУЛАЕВ ')).toBe('sadulaev');
    const page = await provider.athletes(latin('Тест'), 1);
    expect(page.items[0].lastName).toBe('Test');
    expect(JSON.stringify(page)).not.toContain('birth');
    expect(request).toHaveBeenCalledWith('rpc', '/rpc/v1/athlete/search', { json: { query: 'test', page: 1, limit: 40 } });
  });

  it('сохраняет рейтинг и категорию каждого спортсмена в результатах поиска', async () => {
    const items = [
      { ...athlete, world_ranking: { rank: 2, weight_category: { sport: 'gr', age: 'senior', weight: '67' } } },
      { ...athlete, id: '43', slug: 'second',
        world_ranking: { rank: 9, weight_category: { sport: 'fs', age: 'u20', weight: '57' } } },
    ];
    const request = jest.fn().mockResolvedValue(JSON.stringify({ json: { items, meta: { count: 2 } } }));
    const provider = new UwwSource({ request } as unknown as CatalogHttp, new CatalogCache());
    expect((await provider.athletes('test', 1)).items).toMatchObject([
      { rank: 2, discipline: 'Греко-римская борьба', ageGroup: 'Взрослые', weightClass: '67 кг' },
      { rank: 9, discipline: 'Вольная борьба', ageGroup: 'U20', weightClass: '57 кг' },
    ]);
  });

  it('сбрасывает отказ и просроченную запись, ограничивает кэш', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1000);
    const cache = new CatalogCache();
    const read = jest.fn().mockRejectedValueOnce(new Error()).mockResolvedValue('ok');
    await expect(cache.load('key', 5, read)).rejects.toThrow();
    await cache.load('key', 5, read);
    await cache.load('key', 5, read);
    expect(read).toHaveBeenCalledTimes(2);
    now.mockReturnValue(6001);
    expect(cache.keys('key')).toEqual([]);
    for (let i = 0; i < 520; i++) await cache.load('year' + i, 5, read);
    expect(cache.keys('year')).toHaveLength(512);
  });

  it('не разрешает подмену хоста, уважает Retry-After и не раскрывает детали таймаута', async () => {
    const request = jest.spyOn(axios, 'request').mockResolvedValueOnce({
      status: 429, headers: { 'retry-after': '60' },
    }).mockRejectedValue(new Error('timeout with credentials'));
    const http = new CatalogHttp();
    await expect(http.request('site', '//internal.invalid')).rejects.toThrow('адрес');
    await expect(http.request('rpc', '/a')).rejects.toThrow('Нет ответа');
    await expect(http.request('rpc', '/b')).rejects.toThrow('Нет ответа');
    await expect(http.request('site', '/c')).rejects.toThrow('Нет ответа');
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[0][0]).toMatchObject({ maxRedirects: 0, timeout: 4500 });
    expect(retryDelay('Thu, 01 Jan 1970 00:00:02 GMT', 1000)).toBe(1000);
  });

  it('повторяет краткий 429 только один раз', async () => {
    const request = jest.spyOn(axios, 'request').mockResolvedValue({ status: 429, headers: { 'retry-after': '0' } });
    await expect(new CatalogHttp().request('site', '/events/x')).rejects.toThrow();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('читает данные, не выполняя HTML или неизвестные действия', () => {
    const data = flight('<script>self.__next_f.push([1,"{\\"value\\":[{\\"t\\":\\"{]}\\"}]}"])</script>');
    expect(pageField(data, 'value', '[{')).toEqual([{ t: '{]}' }]);
    const token = 'a'.repeat(42);
    const script = (name: string) => `createServerReference)("${token}",x.callServer,void 0,x.findSourceMapURL,"${name}")`;
    expect(readActions(script('fetchEntries') + script('updateEntries'))).toEqual({ fetchEntries: token });
  });

  it('не переносит промежуточный балл в результаты', () => {
    const row = { entry1: { id: 'a', athlete }, technical_points: { entry1: 1, entry2: 2 } };
    expect(uwwMatch(row).redScore).toBeUndefined();
    expect(uwwMatch({ ...row, victory_type: 'VPO' })).toMatchObject({ redScore: 1, blueScore: 2, finished: true });
  });

  it('понимает спортивные коды в обоих полях страны, сохраняя различие между сборными', () => {
    const venue = (iso_code: string, ioc_code?: string) => uwwEvent({
      ...event, location: { city: [{ name: 'Test', country: { iso_code, ioc_code } }] },
    })?.countryCode;
    expect(venue('SAM')).toBe('WS');
    expect(venue('ASA')).toBe('AS');
    expect(venue('CGO')).toBe('CG');
    expect(venue('COD')).toBe('CD');
    expect(venue('GBS')).toBe('GW');
    expect(venue('GUA')).toBe('GT');
    expect(venue('UNK', 'MRI')).toBe('MU');
    expect(venue('BRN', 'BRU')).toBe('BN');
    expect(venue('BRN', 'BRN')).toBe('BH');
    expect(venue('AIN')).toBeUndefined();
    expect(countryCode('YUG')).toBeUndefined();
  });

  it('распознаёт архивное обозначение страны, не назначая неизвестному городу её столицу', () => {
    const key = 'B'.repeat(32);
    const [item] = historicalCalendar(`<tr id=${key} onclick=href_click('wkid=${key}')>
      <td>2025-01-03</td><td>Test</td><td>Unknown (NMK)</td></tr>`, 2025);
    expect(item.countryCode).toBe('MK');
    expect(knownCity(item.countryCode, item.city)).toBeUndefined();
  });

  it('проверяет регион в составном названии, сохраняя неоднозначность одноимённых городов', () => {
    expect(knownCity('ZA', 'Polokwane Limpopo')?.aliases).toContain('Полокване');
    expect(knownCity('ZA', 'Polokwane, Gauteng')).toBeUndefined();
    expect(knownCity('US', 'Springfield')).toBeNull();
    expect(knownCity('US', 'Springfield, Illinois')).toBeTruthy();
    expect(knownCity('US', 'Springfield, Illinois')).not.toBe(knownCity('US', 'Springfield, Missouri'));
  });

  it('извлекает исторический турнир и медали из разрешённых строк', () => {
    const key = 'A'.repeat(32);
    const row = `<tr id=${key} onclick=href_click('wkid=${key}')>
      <td>1912-01-01</td><td>Cup &amp; Games</td><td>Athens (GRE)</td><td>Seniors</td><td>GR</td></tr>`;
    const [old] = historicalCalendar(row, 1912);
    expect(old).toMatchObject({ countryCode: 'GR', title: 'Cup & Games', city: 'Athens' });
    expect(historicalCalendar(row.replace('GR</td>', 'LL</td>'), 1912)[0].disciplines).toEqual(['Вольная борьба']);
    expect(historicalCalendar(row.replace('GR</td>', 'LF</td>'), 1912)[0].disciplines).toEqual(['Женская борьба']);
    expect(reference(sourceId(old), 'event')).toMatchObject({ source: 'historical', externalId: key });
    expect(historicMedals(`<tr><td><a href='daten.php?wkid=${key}&gkl=2'>50</a></td>
      <td><a href='daten.php?spid=${key}'>Example, A</a></td><td><img alt=GER></td></tr>`))
      .toMatchObject([{ place: 1, athlete: { countryCode: 'DE', lastName: 'Example' } }]);
  });
});
