import { generateMetadata, default as EventPage } from './[eventId]/page';
import { metadata as multiview } from './[eventId]/multiview/page';
import { GET as robots } from '../robots.txt/route';
import { GET as sitemap } from '../sitemap.xml/route';

jest.mock('react', () => ({ ...jest.requireActual('react'), cache: (fn: unknown) => fn }));
jest.mock('@/lib/phone-request', () => ({ isPhoneRequest: () => false }));
jest.mock('server-only', () => ({}), { virtual: true });
jest.mock('@/components/BoutFeed', () => ({ BoutFeed: 'article' }));
jest.mock('./MultiviewStage', () => ({ MultiviewRoute: 'div' }));

const fetchMock = jest.spyOn(globalThis, 'fetch');
const params = { eventId: 'cup-1' };
const event = {
  id: params.eventId, title: 'Кубок Сибири', sport: 'Борьба', city: 'Новосибирск',
  startsOn: '2026-12-15', endsOn: '2026-12-16', posterUrl: '/api/v1/public/events/cup-1/poster',
  subscribed: true, venues: [],
};

beforeEach(() => { fetchMock.mockReset(); });
afterAll(() => fetchMock.mockRestore());

it('старая ссылка на вкладку эфира переходит на общий экран, ссылка на схватку приоритетнее', async () => {
  fetchMock.mockImplementation(async () => Response.json({ ...event, isLive: true, venues: [{ hlsUrl: '/live.m3u8' }] }));
  const searchParams = { tab: 'broadcasts', venueNumber: '1' };
  await expect(EventPage({ params, searchParams })).rejects.toMatchObject({
    digest: expect.stringContaining('replace;/events/cup-1/multiview;'),
  });
  const bout = await EventPage({ params, searchParams: { ...searchParams, boutId: 'q-3' } });
  expect(bout.props.incomingQuery).toContain('boutId=q-3');
});

it('показывает публичную афишу в метаданных и открывает переданную ссылкой схватку', async () => {
  fetchMock.mockImplementation(async () => Response.json(event));
  const meta = await generateMetadata({ params });
  expect(meta.title).toBe(event.title);
  expect(meta.description).toContain('Новосибирск');
  expect(meta.alternates?.canonical).toBe('/events/cup-1');
  expect(meta.openGraph).toMatchObject({ type: 'website', url: '/events/cup-1', images: [{ url: event.posterUrl }] });
  expect(JSON.stringify(meta)).not.toContain('subscribed');
  const page = await EventPage({ params, searchParams: { boutId: 'q-3' } });
  expect(page.props.incomingQuery).toBe('boutId=q-3');
  expect(page.props.initialTitle).toBe(event.title);
  expect(JSON.stringify(page.props)).not.toContain('subscribed');
  expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(/events\/cup-1$/), expect.objectContaining({ headers: undefined }));
});

it.each(['uww:00000000-0000-0000-0000-000000000001:cup', 'historical:0123456789ABCDEF0123456789ABCDEF:1896'])(
  'не кодирует ключ %s повторно при открытии страницы из App Router', async id => {
    const params = { eventId: encodeURIComponent(id) };
    fetchMock.mockImplementation(async () => Response.json({ ...event, id }));
    const meta = await generateMetadata({ params });
    const page = await EventPage({ params, searchParams: {} });
    expect(page.props.eventId).toBe(id);
    expect(page.props.initialTitle).toBe(event.title);
    expect(meta.alternates?.canonical).toBe(`/events/${params.eventId}`);
    expect(fetchMock).toHaveBeenLastCalledWith(expect.stringContaining(`events/${params.eventId}`), expect.anything());
  },
);

it.each([404, 503])('не индексирует недоступный турнир при ответе %s', async status => {
  fetchMock.mockResolvedValueOnce(Response.json(event, { status }));
  const meta = await generateMetadata({ params });
  expect(meta.robots).toMatchObject({ index: false });
  expect(JSON.stringify(meta)).not.toContain(event.title);
  expect(meta.alternates).toBeUndefined();
});

it('не запрашивает неподходящий идентификатор и не индексирует отдельный экран мультивью', async () => {
  const meta = await generateMetadata({ params: { eventId: '..' } });
  expect(fetchMock).not.toHaveBeenCalled();
  expect(meta.robots).toMatchObject({ index: false });
  expect(multiview.robots).toMatchObject({ index: false });
});

it('при сбое API сохраняет каталоги в sitemap, разрешает афишу и скрывает ключи просмотра', async () => {
  fetchMock.mockRejectedValueOnce(new Error('offline'));
  const request = new Request('https://test.example/sitemap.xml', { headers: { host: 'test.example' } });
  const xml = await (await sitemap(request)).text();
  for (const path of ['events', 'map', 'streams', 'archive', 'organizations']) {
    expect(xml).toContain('/' + path + '</loc>');
  }
  expect(xml).not.toContain('/dashboard');
  const rules = await (await robots(request)).text();
  expect(rules).toContain('Allow: /api/v1/public/events/*/poster');
  expect(rules).toContain('Disallow: /*?key=');
});
