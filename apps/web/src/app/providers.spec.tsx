import { useQuery } from '@tanstack/react-query';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { api, SESSION_CHANGE_KEY } from '@/lib/api';
import { BoutLike } from '@/components/BoutLike';
import { TournamentSubscription } from '@/components/TournamentSubscription';
import { Providers } from './providers';

const query = jest.fn(async () => 'account');

function Personalized({ name }: { name: string }) {
  const { data } = useQuery({ queryKey: [name, 'cup'], queryFn: query, initialData: 'guest', staleTime: Infinity });
  return <p>{data}</p>;
}

it('после автоматического продления сессии обновляет гостевые данные ленты, турнира и схваток', async () => {
  jest.useFakeTimers();
  Object.assign(globalThis, { window: Object.assign(new EventTarget(), { location: { pathname: '/' } }) });
  const fetchMock = jest.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(Response.json({ ok: true }))
    .mockResolvedValueOnce(Response.json({ role: 'account' }));
  let tree: ReactTestRenderer | undefined;
  try {
    act(() => {
      tree = create(
        <Providers>
          <Personalized name="public-event-feed" />
          <Personalized name="public-event" />
          <Personalized name="public-bouts" />
          <Personalized name="public-bout-comments" />
          <Personalized name="public-live-streams" />
          <Personalized name="public-scoreboard" />
        </Providers>,
      );
    });
    expect(query).not.toHaveBeenCalled();
    await act(async () => {
      await api.get('/v1/auth/me');
      await jest.advanceTimersByTimeAsync(10);
    });
    expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/v1/auth/refresh', expect.objectContaining({ method: 'POST' }));
    expect(tree!.root.findAllByType('p').map(node => node.children[0]))
      .toEqual(['account', 'account', 'account', 'account', 'account', 'guest']);
  } finally {
    act(() => tree?.unmount());
    fetchMock.mockRestore();
    Reflect.deleteProperty(globalThis, 'window');
    jest.useRealTimers();
  }
});

function Tournament() {
  const event = { subscribed: false };
  const page = { pages: [{ items: [{ id: 'one', liked: false, likeCount: 0 }] }] };
  const { data: detail } = useQuery({
    queryKey: ['public-event', 'cup'], queryFn: async () => event, initialData: event, staleTime: Infinity,
  });
  const { data: feed } = useQuery({
    queryKey: ['public-bouts', 'cup', ''], queryFn: async () => page, initialData: page, staleTime: Infinity,
  });
  return <>
    <TournamentSubscription eventId="cup" subscribed={detail.subscribed} />
    <BoutLike eventId="cup" bout={feed.pages[0].items[0]} active />
  </>;
}

it.each([200, 401])('после смены аккаунта игнорирует запоздалые ответы %i на лайк и подписку', async status => {
  jest.useFakeTimers();
  Object.assign(globalThis, { window: Object.assign(new EventTarget(), { location: { pathname: '/events/cup' } }) });
  let finish!: () => void;
  const wait = new Promise<void>(resolve => { finish = resolve; });
  const fetchMock = jest.spyOn(globalThis, 'fetch').mockImplementation(async path => {
    await wait;
    if (status === 401) return new Response(null, { status });
    return Response.json(String(path).endsWith('/like') ? { liked: true, likeCount: 1 } : { subscribed: true });
  });
  let tree: ReactTestRenderer | undefined;
  try {
    act(() => { tree = create(<Providers><Tournament /></Providers>); });
    await act(async () => {
      for (const button of tree!.root.findAllByType('button')) button.props.onClick();
      await jest.advanceTimersByTimeAsync(10);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await act(async () => {
      window.dispatchEvent(Object.assign(new Event('storage'), { key: SESSION_CHANGE_KEY }));
      await jest.advanceTimersByTimeAsync(10);
      finish();
      await jest.advanceTimersByTimeAsync(10);
    });
    // После 401 прежнего аккаунта нельзя продлевать сессию и повторять действие в новой.
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(tree!.root.findAllByType('button').map(button => button.props['aria-label']))
      .toEqual(['Подписаться', 'Поставить лайк']);
  } finally {
    act(() => tree?.unmount());
    fetchMock.mockRestore();
    Reflect.deleteProperty(globalThis, 'window');
    jest.useRealTimers();
  }
});
